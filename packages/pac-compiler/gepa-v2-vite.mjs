import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('.',import.meta.url))
if(!process.env.PAC_BENCH_DIST)throw Error('Set PAC_BENCH_DIST to a disposable directory')
export default defineConfig({root,base:'./',build:{outDir:process.env.PAC_BENCH_DIST,emptyOutDir:false,rollupOptions:{input:root+'gepa-v2.html'}}})
