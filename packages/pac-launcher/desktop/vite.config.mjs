import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
const path=(x)=>fileURLToPath(new URL(x,import.meta.url))
export default defineConfig({root:path('./'),base:'./',build:{outDir:path('../desktop-dist/'),emptyOutDir:false}})
