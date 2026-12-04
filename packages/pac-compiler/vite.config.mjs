import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
const resolve=x=>fileURLToPath(new URL(x,import.meta.url))
export default defineConfig({root:resolve('./'),base:'./',build:{outDir:process.env.PAC_COMPILER_DIST||resolve('../../dist/compiler/'),emptyOutDir:false,rollupOptions:{input:process.env.PAC_BENCH==='1'?{page:resolve('page.html'),bench:resolve('bench.html'),optimize:resolve('optimize.html')}:{page:resolve('page.html')}}}})
