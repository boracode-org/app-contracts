import {startConnected} from '../serve.mjs'
import {createPgStore} from './store.mjs'
const host=process.env.PAC_PG_HOST,port=Number(process.env.PAC_PG_PORT),password=process.env.PAC_PG_PASSWORD
if((host!=='127.0.0.1'&&!host?.startsWith('/'))||!password||!Number.isInteger(port)||port<1024||port>65535)throw Error('Use a private loopback PostgreSQL connection for the fixture')
if(process.env.PAC_PG_DATABASE!=='postgres'||process.env.PAC_PG_USER!=='pac')throw Error('Use the documented disposable fixture database only')
const {server,url}=await startConnected({
 path:'disposable-postgres-fixture',
 intakeToken:process.env.PAC_FIXTURE_INTAKE,
 schedulerToken:process.env.PAC_FIXTURE_SCHEDULER,
 alternateSchedulerToken:process.env.PAC_FIXTURE_SCHEDULER_B,
 daprAssets:process.env.PAC_DAPR_BROWSER_ASSETS,
 storeFactory:()=>createPgStore({host,port,user:'pac',database:'postgres',password})
})
console.log(JSON.stringify({url,pid:process.pid}))
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>server.close())
