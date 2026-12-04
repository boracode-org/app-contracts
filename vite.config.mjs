import {defineConfig} from 'vite';
export default defineConfig({build:{rollupOptions:{output:{manualChunks(id){
 if(id.includes('node_modules/graphql')||id.includes('node_modules/ajv'))return 'contract-engine';
 if(id.includes('node_modules/react')||id.includes('node_modules/scheduler'))return 'react';
}}}}});
