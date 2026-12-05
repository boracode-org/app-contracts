import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const [dist,chrome,playwright]=process.argv.slice(2);
assert(dist&&chrome&&playwright,'Pass built compiler directory, Chromium path, and Playwright module');
const media={html:'text/html',js:'application/javascript',css:'text/css'};
const serve=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(!/^\/(?:page\.html|assets\/[\w.-]+)$/.test(url.pathname)){res.writeHead(404).end();return;}
 try{res.writeHead(200,{'Content-Type':media[url.pathname.split('.').at(-1)]??'application/octet-stream'}).end(await readFile(join(dist,url.pathname.slice(1))));}
 catch{res.destroy();}
});
await new Promise((resolve,reject)=>{serve.once('error',reject);serve.listen(0,'127.0.0.1',resolve);});
const {chromium}=await import(pathToFileURL(playwright).href);
let browser;
try {
 browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking']});
 const page=await browser.newPage(), errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const origin='http://127.0.0.1:'+serve.address().port;
 await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 await page.goto(origin+'/page.html');
 await page.getByRole('button',{name:'Lint and compile'}).click();
 await page.getByText('Compiled 6 artifacts.',{exact:false}).waitFor();
 const original=JSON.parse(await page.locator('#spec').inputValue());
 const bad={...original,edges:[...original.edges,original.edges[0]]};
 await page.locator('#spec').fill(JSON.stringify(bad));
 await page.getByRole('button',{name:'Lint and compile'}).click();
 await page.getByText('Validation failed; no artifacts emitted.',{exact:true}).waitFor();
 await page.getByText('NONDETERMINISTIC',{exact:false}).first().waitFor();
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({browser:browser.version(),positiveArtifacts:6,negative:'NONDETERMINISTIC',externalRequestsBlocked:true}));
}finally{
 if(browser)await browser.close();
 await new Promise(resolve=>serve.close(resolve));
}
