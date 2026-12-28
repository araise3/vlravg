import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import {resolveProPlayers} from './scripts/pro-players-source.mjs';
import {resolvePingData} from './scripts/ping-map-source.mjs';

// Files Cloudflare Pages serves as-is next to the built app. `assets/` keeps
// its URL (/assets/...), so Vite's own output goes to /_app instead.
const STATIC_FILES=['assets','legacy','_redirects','favicon.svg','showcase.html','riot-probe.html'];

// Folders that hold only files. Without a 404.html in them, Cloudflare answers a
// missing file with the start page and "200 OK". While a new version rolled out,
// a browser got that page in place of the style sheet and kept it for four hours
// (28 Dec 2026). Never put a 404.html at the top: /player/... needs the fallback.
const FILE_FOLDERS=['_app','assets','legacy'];
const NOT_FOUND='<!doctype html><meta charset="utf-8"><title>Not found</title><p>This file does not exist.</p>\n';

function copyStaticFiles(){
  return{
    name:'vlravg-copy-static',
    apply:'build',
    async closeBundle(){
      for(const file of STATIC_FILES){
        if(fs.existsSync(file))fs.cpSync(file,path.join('dist',file),{recursive:true});
      }
      for(const folder of FILE_FOLDERS)fs.writeFileSync(path.join('dist',folder,'404.html'),NOT_FOUND);
      // The pro library is the newest valorant-pro-players release, or the
      // committed snapshot when that cannot be fetched.
      const pros=await resolveProPlayers();
      fs.writeFileSync(path.join('dist','pro-players.json'),pros.text);
      // Likewise the ping map's readings (valorant-ping-map-data), as the
      // data.js the map loads before map.js.
      const pings=await resolvePingData();
      fs.writeFileSync(path.join('dist','assets','ping-map','data.js'),pings.text);
    },
  };
}

// `npm run dev:live` forwards /api to the deployed site instead, for checking
// UI against real accounts (same public quota gate as any visitor).
const LIVE_API='https://vlravg1.pages.dev';

export default defineConfig(({mode})=>({
  plugins:[react(),tailwindcss(),copyStaticFiles()],
  resolve:{alias:{'@':path.resolve(import.meta.dirname,'src')}},
  publicDir:false,
  build:{outDir:'dist',assetsDir:'_app',emptyOutDir:true},
  // `npm run dev` serves the React app with HMR and forwards the API to a
  // local `wrangler pages dev dist` on 8788 (see .claude/launch.json).
  server:{
    port:5173,
    proxy:{'/api':mode==='live'?{target:LIVE_API,changeOrigin:true}:'http://127.0.0.1:8788'},
    // The repo also holds large research folders; never watch or scan them.
    watch:{ignored:['**/.local/**','**/.tools/**','**/.venv-*/**','**/.wrangler/**','**/artifacts/**','**/hidden-mmr-research/**','**/rea-native-los-*/**','**/reference/**','**/legacy/**','**/dist/**']},
  },
  optimizeDeps:{entries:['index.html']},
}));
