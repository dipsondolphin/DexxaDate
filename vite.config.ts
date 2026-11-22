import {defineConfig} from 'vite';
export default defineConfig(({mode})=>({
  server:{proxy:{'/api':'http://127.0.0.1:4100'}},
  plugins:[{
    name:'solace-release-marker',
    transformIndexHtml(){
      return [{tag:'meta',attrs:{name:'solace-release',content:mode==='core'?'core':'preview'},injectTo:'head'}];
    },
  }],
}));
