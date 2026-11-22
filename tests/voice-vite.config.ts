import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
// A separate, ignored output; the production config has no capture alias.
export default defineConfig({root:fileURLToPath(new URL('../',import.meta.url)),resolve:{alias:[{find:/^\.\/voice-capture(?:\.ts)?$/,replacement:fileURLToPath(new URL('./synthetic-voice-capture.ts',import.meta.url))}]},build:{outDir:'.local/voice-fixture-dist',emptyOutDir:true}});
