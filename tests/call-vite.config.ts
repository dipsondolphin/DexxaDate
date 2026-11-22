import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
// A separate ignored output. This alias is never used by the production build.
export default defineConfig({root:fileURLToPath(new URL('../',import.meta.url)),resolve:{alias:[{find:'./call-media',replacement:fileURLToPath(new URL('./synthetic-call-media.ts',import.meta.url))}]},build:{outDir:'.local/call-fixture-dist',emptyOutDir:true}});
