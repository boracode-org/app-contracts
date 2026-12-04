import {defineConfig} from 'vite'
export default defineConfig({base:'./',build:{outDir:process.env.PAC_RENDERERS_DIST,emptyOutDir:false}})
