import React,{useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {createApp} from './runtime.mjs'
const plan=__PAC_PLAN__, spec=__PAC_PRODUCT__, hash=__PAC_ROOT__
const operations=__PAC_OPERATIONS__
const connected=document.documentElement.dataset.connected==='true'
const retail=document.documentElement.dataset.retail==='true'
const products=spec.products, cache='pac.shop.'+hash
let restored
try{if(!connected)restored=JSON.parse(localStorage.getItem(cache))??undefined}catch{}
let app=createApp(plan,{restored,persist:s=>localStorage.setItem(cache,JSON.stringify(s))})
const color={bag:'#b7895c',pouch:'#9a664b',bottle:'#819887'}
function Art({kind,label}){
 return <svg role="img" aria-label={label} viewBox="0 0 320 240" className={'art '+kind}><defs><linearGradient id={'face-'+kind} x2="100%" y2="95%"><stop stopColor={color[kind]}/><stop offset="1" stopColor="#3b3b2a"/></linearGradient></defs>
 <ellipse cx="160" cy="200" rx="99" ry="16" fill="#4c432b" opacity=".15"/>
 {kind==='bag'?<g stroke="#55442e" strokeWidth="4"><path d="M138 55v-9a22 16 0 0 1 44 0v9" fill="none"/><path d="M105 64q55-24 111 0l17 110q3 21-17 23H102q-19-2-17-23z" fill="url(#face-bag)"/><path d="M103 83q56 15 116 0M105 102h109M101 171h119" fill="none"/><rect x="145" y="116" width="31" height="24" rx="5" fill="#e9bc7d"/></g>:kind==='pouch'?<g stroke="#613f32" strokeWidth="4"><rect x="75" y="101" width="169" height="89" rx="19" fill="url(#face-pouch)"/><path d="M83 114h151m-12 0v13" fill="none"/><rect x="144" y="138" width="31" height="19" rx="4" fill="#e99b70"/></g>:<g stroke="#385346" strokeWidth="4"><path d="M139 64h42v26q18 8 21 23v65q0 17-17 17h-50q-17 0-17-17v-65q3-15 21-23z" fill="url(#face-bottle)"/><rect x="137" y="48" width="46" height="27" rx="6" fill="#314c40"/><path d="M126 131h68v29h-68z" fill="#d2dfca" stroke="none"/></g>}
 </svg>
}
const display=spec.presentation??{typography:'editorial',cardRadius:16,collectionGap:16,heroArt:'illustrated',collectionHeading:'Find your next essential'}
const motion=spec.interaction, styles={...Object.fromEntries(Object.entries(spec.design).map(([k,v])=>['--'+k,v])),'--display-face':display.typography==='editorial'?'Georgia,serif':'system-ui,sans-serif','--card-radius':display.cardRadius+'px','--collection-gap':display.collectionGap+'px','--motion':motion.motionMs+'ms','--settle':motion.settleMs+'ms','--ease':motion.easing}
function App(){
 const [view,setView]=useState(()=>app.read()),[route,setRoute]=useState(app.read().state==='completed'?'order':app.read().state==='awaiting_stock'||app.read().state==='reserved'||app.read().state==='paid'||app.read().state==='packed'||app.read().state==='declined'?'checkout':'catalog')
 const [token,login]=useState(''),[session,setSession]=useState(false),[activeOrder,setActiveOrder]=useState(null)
 const [orders,setOrders]=useState(()=>{try{return connected?[]:JSON.parse(localStorage.getItem(cache+'.orders'))??[]}catch{return []}})
 const [search,setSearch]=useState(''),[group,setGroup]=useState('All'),[selected,select]=useState(products[0].id),[status,announce]=useState(''),[busy,working]=useState(false),[pay,setPay]=useState('approve')
 const h=useRef(),content=useRef(),credential=useRef(),feedback=useRef(),mounted=useRef(false),pendingCheckout=useRef(null)
 useEffect(()=>{if(mounted.current)(motion.focus.navigation==='heading'?h:content).current?.focus();else mounted.current=true},[route])
 const lines=products.filter(x=>view.fields[x.quantity]>0), count=lines.reduce((n,x)=>n+view.fields[x.quantity],0)
 const total=lines.reduce((n,x)=>n+x.priceMinor*view.fields[x.quantity],0)
 const format=x=>new Intl.NumberFormat('en-US',{style:'currency',currency:products[0].currency}).format(x/100)
 async function remote(path,body){
  const r=await fetch(path,{headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
  return r.json()
 }
 async function openOrders(){
  if(!retail)return setRoute('history')
  try{const r=await remote('/api/orders');if(!r.ok)throw Error('Orders unavailable.');setOrders(r.orders);setRoute('history')}
  catch{announce('Could not load your orders.')}
 }
 const orderAction=activeOrder&&operations?.lifecycle.edges.find(([from,id])=>from===activeOrder.status&&operations.actions[id].scope==='owner')?.[1]
 async function requestReturn(){
  if(!activeOrder||!orderAction||busy)return
  working(true)
  try{
   const r=await remote('/api/orders/'+activeOrder.id+'/actions/'+orderAction,{key:crypto.randomUUID(),revision:activeOrder.revision})
   if(r.ok){setActiveOrder(r.order);announce('Return requested.')}else announce('Return could not be requested: '+r.code)
  }catch{announce('No confirmation received. Check your order status.')}finally{working(false)}
 }
 async function signIn(e){
  e.preventDefault();working(true)
  try{
   const r=await remote('/api/state')
   if(!Number.isSafeInteger(r.revision)){announce('That preview credential was not accepted.');(motion.focus.credentialFailure==='credential'?credential:feedback).current?.focus();return}
   setView(r);setSession(true);setRoute(plan.machine.terminal.includes(r.state)?'order':'catalog');announce('Connected to the store.')
  }catch{announce('Could not reach the store.')}finally{working(false)}
 }
 const act=(id,role)=>app.dispatch({id:role==='shopper'?'preview-shopper':'preview-host-'+role,role},id,{key:crypto.randomUUID(),revision:app.read().revision,input:{}})
 async function edit(it,id){
  if(connected&&(!session||busy))return
  if(connected)working(true)
  try{const r=connected?await remote('/api/actions/'+id,{key:crypto.randomUUID(),revision:view.revision,input:{}}):act(id,spec.customerRole);if(r.ok){setView(connected?r:app.read());announce(id===it.add?it.name+' added to your bag.':it.name+' removed from your bag.')}else announce(r.code==='BASKET_LIMIT'?'Your bag is at its quantity limit.':'No cart change was made.')}catch{announce('Could not save the bag.')}finally{if(connected)working(false)}}
 async function buy(){
  if(busy)return
  working(true);announce('Checking availability…')
  if(connected){
   try{
    pendingCheckout.current??={key:crypto.randomUUID(),revision:view.revision,choice:pay}
    const r=await remote('/api/checkout',pendingCheckout.current)
    pendingCheckout.current=null
    if(!r.ok){announce('Checkout was not applied: '+r.code.toLowerCase().replaceAll('_',' ')+'.');(motion.focus.checkoutFailure==='feedback'?feedback:h).current?.focus();return}
    if(retail&&r.order){setActiveOrder(r.order);const cart=await remote('/api/state');if(Number.isSafeInteger(cart.revision))setView(cart);setRoute('order');announce('Order placed.')}
    else{setView(r);setRoute('order');announce(r.state==='completed'?'Order confirmed.':'Checkout did not complete. No real payment was made.')}
   }catch{announce('No confirmation received. Retry checkout with the same request.')}finally{working(false)}
   return
  }
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
  setTimeout(()=>{
   try{
    if(app.read().state==='basket'&&!act(spec.checkout,spec.customerRole).ok)throw Error('Checkout could not start.')
    const stage=app.read().state
    const steps=stage==='declined'||(!['paid','packed'].includes(stage)&&pay==='decline')?spec.declineSteps:spec.serviceSteps
    for(const x of steps){const a=plan.actions[x]
     const from=plan.machine.edges.find(e=>e[1]===x)?.[0]
     if(from!==app.read().state)continue
     const r=act(x,a.roles[0])
     if(!r.ok){
      if(r.code==='STOCK_SHORT'){act(spec.shortStep,plan.actions[spec.shortStep].roles[0]);break}
      throw Error('The order needs your review.')
     }
    }
    const latest=app.read();setView(latest);setRoute('order')
    announce(latest.state==='completed'?'Order confirmed.':latest.state==='cancelled'?'Payment declined. The stock reservation was released.':'Some items are no longer available. No payment was taken.')
   }catch(e){setView(app.read());announce(e.message)}finally{working(false)}
  },reduced?0:motion.settleMs)
 }
 function newBag(){
  try{
   if(!plan.machine.terminal.includes(view.state))return
   if(orders.length>=30){announce('This demo reached its local order limit.');return}
   const saved=[{id:crypto.randomUUID(),state:view.state,quantity:count,total},...orders]
   localStorage.setItem(cache+'.orders',JSON.stringify(saved))
   const init=createApp(plan).read()
   const carryStock=Object.fromEntries(products.map(x=>[x.stock,view.fields[x.stock]]))
   const seed={state:init.state,revision:0,fields:{...init.fields,...carryStock},events:[],receipts:{}}
   const fresh=createApp(plan,{restored:seed,persist:s=>localStorage.setItem(cache,JSON.stringify(s))})
   localStorage.setItem(cache,JSON.stringify(seed))
   app=fresh;setOrders(saved);setView(app.read());setRoute('catalog');announce('A new bag is ready.')
  }
  catch{announce('Could not reset this local preview.')}
 }
 const item=products.find(x=>x.id===selected)??products[0]
 const visible=products.filter(p=>(group==='All'||p.group===group)&&[p.name,p.group,p.description].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
 const routeTo=r=>{if(!busy)setRoute(r)}
 if(connected&&!session)return <div className="shop" style={styles}><main className="shell"><section className="panel"><p className="eyebrow">{spec.brand}</p><h1>Sign in to the demo store</h1><p>The connected preview keeps your bag and order on its local server. Use the fixture shopper credential.</p><form onSubmit={signIn}><label>Shopper credential <input ref={credential} type="password" required value={token} onChange={e=>login(e.target.value)}/></label><p><button className="primary" disabled={busy}>Sign in</button></p></form><p role="status" tabIndex="-1" ref={feedback}>{status}</p></section></main></div>
 return <div className="shop" style={styles}>
 <a className="skip" href="#content">Skip to content</a>
 <header className="shell"><button className="brand" onClick={()=>routeTo('catalog')}>{spec.brand}</button><nav aria-label="Store navigation"><button onClick={()=>routeTo('catalog')}>Shop</button><button onClick={()=>openOrders()}>Orders</button><button className="bag-button" onClick={()=>routeTo('bag')}>Bag <span aria-label={count+' items'} key={count} className="count">{count}</span></button></nav></header>
 <main id="content" className="shell" tabIndex="-1" ref={content}>
 <div key={route} className="route">
 {route==='catalog'&&<><section className={display.heroArt==='text_only'?'hero hero-text':'hero'}><div><p className="eyebrow">GEAR FOR THE WAY THERE</p><h1 tabIndex="-1" ref={h}>{spec.hero}</h1><p>{spec.tagline}</p><a className="primary" href="#collection">Explore the collection</a></div>{display.heroArt==='illustrated'&&<Art kind="bag" label="Illustration of a carry-on bag"/>}</section>
 <section id="collection"><div className="split"><div><p className="eyebrow">THE TRAVEL EDIT</p><h2>{display.collectionHeading}</h2></div><label className="search">Search products<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Try “pouch”"/></label></div>
 <div className="filters" aria-label="Product groups">{['All',...new Set(products.map(x=>x.group))].map(g=><button aria-pressed={group===g} key={g} onClick={()=>setGroup(g)}>{g}</button>)}</div>
 <div className="products">{visible.map(x=><article key={x.id}><div className="art-link"><Art kind={x.art} label={x.name}/></div><div className="card-copy"><p className="eyebrow">{x.group}</p><h3><button onClick={()=>{select(x.id);routeTo('product')}}>{x.name}</button></h3><p>{format(x.priceMinor)}</p><button className="outline" disabled={busy||view.state!=='basket'||view.fields[x.quantity]>=view.fields[x.stock]} onClick={()=>edit(x,x.add)}>Add {x.name} to bag</button></div></article>)}</div>
 {!visible.length&&<p className="empty">No matching products. Try another search or category.</p>}</section></>}
 {route==='product'&&<div className="detail"><Art kind={item.art} label={item.name}/><div><p className="eyebrow">{item.group}</p><h1 tabIndex="-1" ref={h}>{item.name}</h1><p>{item.description}</p><strong className="price">{format(item.priceMinor)}</strong><ul>{item.details.map(x=><li key={x}>{x}</li>)}</ul><button className="primary" disabled={busy||view.state!=='basket'||view.fields[item.quantity]>=view.fields[item.stock]} onClick={()=>edit(item,item.add)}>Add to bag</button></div></div>}
 {route==='bag'&&<section className="panel"><p className="eyebrow">YOUR COLLECTION</p><h1 tabIndex="-1" ref={h}>Shopping bag</h1>{lines.length?lines.map(x=><div className="line" key={x.id}><Art kind={x.art} label={x.name}/><div><strong>{x.name}</strong><p>{format(x.priceMinor)}</p><div className="quantity"><button aria-label={'Remove '+x.name} disabled={busy||view.state!=='basket'} onClick={()=>edit(x,x.remove)}>−</button><span>{view.fields[x.quantity]}</span><button aria-label={'Add '+x.name} disabled={busy||view.state!=='basket'||view.fields[x.quantity]>=view.fields[x.stock]} onClick={()=>edit(x,x.add)}>+</button></div></div><strong>{format(x.priceMinor*view.fields[x.quantity])}</strong></div>):<p className="empty">Your bag is empty.</p>}
 <div className="total"><span>Subtotal</span><strong>{format(total)}</strong></div>
 {count>0&&view.state==='basket'?<button className="primary" onClick={()=>routeTo('checkout')}>Continue to checkout</button>:<button className="outline" onClick={()=>routeTo(plan.machine.terminal.includes(view.state)?'order':'catalog')}>{plan.machine.terminal.includes(view.state)?'View order':'Continue shopping'}</button>}</section>}
 {route==='checkout'&&<section className="panel"><p className="eyebrow">REVIEW BEFORE PLACING</p><h1 tabIndex="-1" ref={h}>Checkout</h1><p>Demo store. No card details, orders or payments leave this browser.</p>{lines.map(x=><div className="receipt-row" key={x.id}><span>{view.fields[x.quantity]} × {x.name}</span><strong>{format(x.priceMinor*view.fields[x.quantity])}</strong></div>)}<div className="total"><span>Total</span><strong>{format(total)}</strong></div><label>Test payment <select disabled={busy||!!pendingCheckout.current} value={pay} onChange={e=>setPay(e.target.value)}><option value="approve">Approval</option><option value="decline">Decline</option></select></label><p><button className="primary" disabled={busy||!count} onClick={buy}>{busy?'Placing order…':'Place demo order'}</button></p></section>}
 {route==='history'&&retail&&<section className="panel"><h1 tabIndex="-1" ref={h}>Orders</h1>{orders.length?orders.map(o=><article className="receipt-row" key={o.id}><div><strong>{o.lines.map(x=>x.name).join(', ')}</strong><p>{o.status.replaceAll('_',' ')} · {format(o.totalMinor)}</p></div><button className="outline" onClick={()=>{setActiveOrder(o);routeTo('order')}}>View order</button></article>):<p className="empty">No orders yet.</p>}</section>}
 {route==='history'&&!retail&&<section className="panel"><h1 tabIndex="-1" ref={h}>Orders</h1>{(!orders.length&&!plan.machine.terminal.includes(view.state))?<p className="empty">No orders yet.</p>:<><ul>{orders.map(o=><li key={o.id}>{o.state.replaceAll('_',' ')} · {o.quantity} items · {format(o.total)}</li>)}</ul>{plan.machine.terminal.includes(view.state)&&<button className="outline" onClick={()=>routeTo('order')}>View latest order</button>}</>}</section>}
 {route==='order'&&retail&&activeOrder&&<section className="panel"><p className="eyebrow">ORDER STATUS</p><h1 tabIndex="-1" ref={h}>{activeOrder.status==='paid'?'Order placed':activeOrder.status.replaceAll('_',' ')}</h1><p>{format(activeOrder.totalMinor)} · {activeOrder.lines.map(x=>x.name).join(', ')}</p><ul className="tracking">{activeOrder.history.map(e=><li key={e.revision}>{e.status.replaceAll('_',' ')}</li>)}</ul>{orderAction&&<button className="primary" disabled={busy} onClick={requestReturn}>{operations.actions[orderAction].label}</button>}<p><button className="outline" onClick={openOrders}>View orders</button></p></section>}
 {route==='order'&&(!retail||!activeOrder)&&<section className="panel"><p className="eyebrow">ORDER STATUS</p><h1 tabIndex="-1" ref={h}>{view.state==='completed'?'Order confirmed':view.state==='cancelled'?'Payment declined':view.state==='stock_short'?'Stock unavailable':'Order in progress'}</h1><p>{view.state==='completed'?'Stock was packed and fulfillment was recorded.':'No real payment was made.'}</p><ul className="tracking">{view.events.filter(x=>['ordering','catalog','payment'].includes(x.service)).map(e=><li key={e.revision}>{e.type.replaceAll('_',' ')}</li>)}</ul>{!connected&&<button className="outline" onClick={newBag}>Start a new demo bag</button>}</section>}
 </div><p role="status" tabIndex="-1" ref={feedback} className="notice">{status}</p>
 </main><footer className="shell">Built from Portable App Contracts. {!connected&&<a href="./debug.html">Developer console</a>}</footer></div>
}
createRoot(document.getElementById('root')).render(<App/>)
