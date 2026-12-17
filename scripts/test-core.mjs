import {access,readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const staticRoot=resolve(root,'dist-core');
try{await access(resolve(staticRoot,'index.html'));}
catch{throw Error('Build the member application with npm run build:core before running core tests.');}
const tests=(await readdir(resolve(root,'tests'))).filter(name=>name.endsWith('.test.mjs')).sort();
if(!tests.length)throw Error('No core regression files found.');
const code=await new Promise((ok,fail)=>{
 const child=spawn(process.execPath,['--test','--test-concurrency=1',...tests.map(name=>resolve(root,'tests',name))],{
  cwd:root,stdio:'inherit',env:{...process.env,WEB_STATIC_ROOT:staticRoot},windowsHide:true,
 });
 child.on('error',fail);child.on('exit',value=>ok(value??1));
});
process.exitCode=code;
