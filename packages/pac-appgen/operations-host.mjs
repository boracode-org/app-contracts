import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {createApp} from './runtime.mjs'
const fail=(status,code)=>({ok:false,status,code})
const keyOK=/^[a-zA-Z0-9_-]{8,60}$/
const owned=(o,k)=>Object.hasOwn(o,k)
const json=JSON.stringify
const object=x=>x&&typeof x==='object'&&!Array.isArray(x)
const digest=x=>createHash('sha256').update(json(x)).digest('hex')
const validKey=c=>object(c)&&typeof c.key==='string'&&keyOK.test(c.key)&&Number.isSafeInteger(c.revision)&&c.revision>=0
export function operationsHost(plan,surface,path,fixture){
 const {product,operations:op}=surface
 if(!op)throw Error('Operations subcontract is required')
 const version=digest({plan,product,op,fixture:fixture??null}), db=new DatabaseSync(path)
 db.exec(`PRAGMA busy_timeout=4000;PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS store_meta(version TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS store_inventory(sku TEXT PRIMARY KEY, stock INTEGER NOT NULL CHECK(stock>=0));
 CREATE TABLE IF NOT EXISTS store_carts(owner TEXT PRIMARY KEY, body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS store_orders(id TEXT PRIMARY KEY, owner TEXT NOT NULL, status TEXT NOT NULL, rev INTEGER NOT NULL, body TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS store_orders_by_owner ON store_orders(owner);
 CREATE TABLE IF NOT EXISTS store_receipts(actor TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(actor,request));`)
 function atomic(fn){
  db.exec('BEGIN IMMEDIATE')
  try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}
 }
 atomic(()=>{
  const v=db.prepare('SELECT version FROM store_meta').all()
  if(v.length&&v.some(x=>x.version!==version))throw Error('Store requires explicit version migration')
  db.prepare('INSERT OR IGNORE INTO store_meta VALUES (?)').run(version)
  for(const p of product.products)db.prepare('INSERT OR IGNORE INTO store_inventory VALUES (?,?)').run(p.id,fixture?.inventory[p.id]??plan.fields[p.stock].initial)
 })
 const stock=()=>Object.fromEntries(db.prepare('SELECT sku,stock FROM store_inventory').all().map(r=>[r.sku,r.stock]))
 function cartFor(id){
  const prior=db.prepare('SELECT body FROM store_carts WHERE owner=?').get(id)
  const seeded=createApp(plan).snapshotForHost()
  const s=prior?JSON.parse(prior.body):seeded
  const shared=stock()
  for(const p of product.products)s.fields[p.stock]=shared[p.id]
  return createApp(plan,{restored:s})
 }
 function putCart(id,body){
  db.prepare('INSERT INTO store_carts VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET body=excluded.body').run(id,json(body))
 }
 const shopper=actor=>actor.role===op.customerRole
 const staff=actor=>op.staffRoles.includes(actor.role)
 function withReceipt(actor,cmd,operation,fn){
  const fingerprint=digest(operation)
  return atomic(()=>{
   const prior=db.prepare('SELECT fingerprint,body FROM store_receipts WHERE actor=? AND request=?').get(actor.id,cmd.key)
   if(prior)return prior.fingerprint===fingerprint?JSON.parse(prior.body):fail(409,'KEY_REUSE')
   const response=fn()
   if(response.ok)db.prepare('INSERT INTO store_receipts VALUES (?,?,?,?)').run(actor.id,cmd.key,fingerprint,json(response))
   return response
  })
 }
 function state(actor){
  if(!shopper(actor))return fail(403,'ROLE_DENIED')
  return cartFor(actor.id).read()
 }
 function cart(actor,action,args){
  if(!shopper(actor)||!product.products.some(p=>p.add===action||p.remove===action))return fail(403,'ROLE_DENIED')
  if(!validKey(args)||Object.keys(args).sort().join()!=='input,key,revision')return fail(400,'BAD_COMMAND')
  return withReceipt(actor,args,['cart',action,args.revision,args.input],()=>{
   const app=cartFor(actor.id),r=app.dispatch(actor,action,args)
   if(r.ok)putCart(actor.id,app.snapshotForHost())
   return r
  })
 }
 function checkout(actor,args){
  if(!shopper(actor))return fail(403,'ROLE_DENIED')
  if(!validKey(args)||Object.keys(args).sort().join()!=='choice,key,revision'||!['approve','decline'].includes(args.choice))return fail(400,'BAD_COMMAND')
  return withReceipt(actor,args,['checkout',args.revision,args.choice],()=>{
   const app=cartFor(actor.id)
   const r=app.checkout(actor,{...product,serviceSteps:op.checkout.approved},args,[op.checkout.startingStatus,op.checkout.declineTerminal,op.checkout.stockTerminal])
   if(!r.ok)return r
   if(r.state!==op.checkout.startingStatus)return {...r,orderId:null}
   const id=randomUUID()
   const lines=product.products.filter(p=>r.fields[p.quantity]>0).map(p=>({sku:p.id,name:p.name,quantity:r.fields[p.quantity],unitMinor:p.priceMinor,currency:p.currency}))
   for(const p of product.products)db.prepare('UPDATE store_inventory SET stock=? WHERE sku=?').run(r.fields[p.stock],p.id)
   const order={id,status:r.state,revision:0,lines,totalMinor:lines.reduce((n,x)=>n+x.quantity*x.unitMinor,0),currency:product.products[0].currency,history:[{revision:0,status:r.state,action:'checkout'}]}
   db.prepare('INSERT INTO store_orders VALUES (?,?,?,?,?)').run(id,actor.id,order.status,0,json(order))
   const seeded=createApp(plan).snapshotForHost();seeded.revision=r.revision+1
   putCart(actor.id,seeded)
   return {...r,orderId:id,order}
  })
 }
 function listed(actor){
  if(!shopper(actor)&&!staff(actor))return fail(403,'ROLE_DENIED')
  const rows=shopper(actor)?db.prepare('SELECT body FROM store_orders WHERE owner=? ORDER BY rowid DESC LIMIT 50').all(actor.id):db.prepare('SELECT body FROM store_orders ORDER BY rowid DESC LIMIT 50').all()
  return {ok:true,orders:rows.map(r=>JSON.parse(r.body)),...(!shopper(actor)?{actions:Object.fromEntries(Object.entries(op.actions).filter(([,a])=>a.role===actor.role).map(([id,a])=>[id,{...a,from:op.lifecycle.edges.filter(e=>e[1]===id).map(e=>e[0])}])),inventory:stock()}: {})}
 }
 function orderAction(actor,id,action,cmd){
  if(!owned(op.actions,action))return fail(404,'ORDER_ACTION_NOT_FOUND')
  const a=op.actions[action]
  if(a.role!==actor.role)return fail(403,'ROLE_DENIED')
  if(!validKey(cmd)||Object.keys(cmd).sort().join()!=='key,revision')return fail(400,'BAD_COMMAND')
  return withReceipt(actor,cmd,['order',id,action,cmd.revision],()=>{
   const row=db.prepare('SELECT owner,status,rev,body FROM store_orders WHERE id=?').get(id)
   if(!row||(a.scope==='owner'&&row.owner!==actor.id))return fail(404,'ORDER_NOT_FOUND')
   if(cmd.revision!==row.rev)return fail(409,'STALE_REVISION')
   const next=op.lifecycle.edges.find(e=>e[0]===row.status&&e[1]===action)
   if(!next)return fail(409,'ORDER_ACTION_UNAVAILABLE')
   const o=JSON.parse(row.body),revision=row.rev+1
   if(a.effect==='restock')for(const line of o.lines)db.prepare('UPDATE store_inventory SET stock=stock+? WHERE sku=?').run(line.quantity,line.sku)
   const result={...o,status:next[2],revision,history:[...o.history,{revision,status:next[2],action}]}
   db.prepare('UPDATE store_orders SET status=?,rev=?,body=? WHERE id=?').run(result.status,revision,json(result),id)
   return {ok:true,key:cmd.key,order:result}
  })
 }
 return {state,cart,checkout,listed,orderAction,close:()=>db.close()}
}
