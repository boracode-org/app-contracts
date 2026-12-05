import React,{useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import './view.css'
const pac=window.pacDesktop
const tag=p=>p.id+'@'+p.version
async function read(promise){
 const x=await promise
 if(!x?.ok)throw Error(x?.error??'The desktop connection is unavailable.')
 return x.value
}
function App(){
 const [url,form]=useState('http://127.0.0.1:4316/'),[source,setSource]=useState(null),[catalog,setCatalog]=useState(null),[installed,setInstalled]=useState([]),[tab,select]=useState('catalog'),[error,setError]=useState(''),[busy,wait]=useState(false),[message,setMessage]=useState(''),[review,setReview]=useState(null),[run,setRun]=useState(null),[input,setInput]=useState(''),[result,setResult]=useState(null)
 const snapshot=async()=>{const x=await read(pac.snapshot());setSource(x.source);setInstalled(x.installed);return x}
 const job=async(fn)=>{wait(true);setError('');setMessage('');try{await fn()}catch(e){setError(e.message)}finally{wait(false)}}
 useEffect(()=>{if(!pac){setError('Open this UI in the PAC desktop app.');return}
 void job(async()=>{const s=await snapshot();if(s.source){form(s.source);try{setCatalog(await read(pac.catalog()))}catch{setMessage('Source is offline. Installed packages remain available.')}}})},[])
 const connect=e=>{e.preventDefault();void job(async()=>{const cat=await read(pac.connect(url));setCatalog(cat);form(cat.source);await snapshot();setReview(null);select('catalog');setMessage('Connected to '+cat.name)})}
 const confirm=()=>void job(async()=>{const receipt=await read(pac.install(tag(review),review.sha256,review.source));setReview(null);await snapshot();setMessage(receipt.status==='already-installed'?'Already installed.':'Installed '+review.title+'. Nothing was started.')})
 const open=p=>{setRun(p);setInput('');setResult(null);setReview(null)}
 const execute=e=>{e.preventDefault();void job(async()=>{setResult(await read(pac.run(tag(run),input,run.source)))})}
 const list=tab==='catalog'?catalog?.packages??[]:installed
 return <main><header><div className="logo">P</div><div><div className="eyebrow">PORTABLE APP CONTRACTS</div><h1>PAC Launcher</h1></div><span className="state">{source?'Source saved':'Not connected'}</span></header>
 <section className="connect"><form onSubmit={connect}><label htmlFor="address">PAC server or catalog URL</label><div className="row"><input id="address" type="url" required value={url} onChange={e=>form(e.target.value)} /><button disabled={busy||!pac}>Connect</button></div></form><p>Choose a trusted catalog. Packages are verified by digest before install.</p></section>
 <nav aria-label="Package views"><button className={tab==='catalog'?'active':''} aria-current={tab==='catalog'?'page':undefined} onClick={()=>select('catalog')}>Catalog</button><button className={tab==='installed'?'active':''} aria-current={tab==='installed'?'page':undefined} onClick={()=>select('installed')}>Installed · {installed.length}</button></nav>
 <section className="status" aria-live="polite">{error?<p className="error" role="alert">{error}</p>:message?<p>{message}</p>:null}</section>
 {review&&<section className="detail" aria-label="Review installation"><h2>Install {review.title}?</h2><p>{tag(review)} · no permissions granted</p><p>Catalog: {review.source}</p><p className="digest">SHA-256 {review.sha256}</p><div className="row"><button onClick={confirm} disabled={busy}>Confirm install</button><button className="secondary" onClick={()=>setReview(null)}>Cancel</button></div></section>}
 {run&&<section className="detail"><form onSubmit={execute}><h2>{run.title}</h2><label htmlFor="sample">{run.kind==='app'?'Kilometers':'Text to normalize'}</label><div className="row"><input id="sample" value={input} required maxLength={120} onChange={e=>setInput(e.target.value)}/><button disabled={busy}>Run locally</button><button type="button" className="secondary" onClick={()=>setRun(null)}>Close</button></div></form>{result&&<pre aria-live="polite">{JSON.stringify(result.result,null,2)}</pre>}</section>}
 <div className="cards">{list.map(p=><article key={(p.source??'')+tag(p)}><div className="eyebrow">{p.kind==='app'?'APP':'AGENT'} · {p.version}</div><h2>{p.title}</h2><p>{p.summary??p.source}</p>{tab==='catalog'?<button className="secondary" disabled={busy} onClick={()=>{setReview({...p,source:catalog.source});setRun(null)}}>Review install</button>:<button className="secondary" disabled={busy} onClick={()=>open(p)}>Open</button>}</article>)}</div>
 {list.length===0&&!busy&&<p className="empty">{tab==='installed'?'Nothing installed yet.':'Connect to a PAC source to browse its catalog.'}</p>}
 <footer>Prototype · Declarative packages only · No model, account, or background execution</footer></main>
}
createRoot(document.getElementById('root')).render(<App/>)
