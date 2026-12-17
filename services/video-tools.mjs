import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {DomainError} from './domain.mjs';
const localBin=fileURLToPath(new URL('../.local/tools/ffmpeg/bin/',import.meta.url));
export function videoTool(name){return process.env[name==='ffmpeg'?'FFMPEG_PATH':'FFPROBE_PATH']||(existsSync(path.join(localBin,name+'.exe'))?path.join(localBin,name+'.exe'):name);}
export function runVideoTool(name,args,{signal,timeout=90000,cwd}={}){
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new DomainError(409,'Video processing cancelled'));return;}
  const env={PATH:process.env.PATH||'',SystemRoot:process.env.SystemRoot||'',WINDIR:process.env.WINDIR||'',...(cwd?{TEMP:cwd,TMP:cwd}:{})};
  const child=spawn(videoTool(name),args,{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],cwd,env});let output='',error='',failure=null;
  const stop=()=>{failure=new DomainError(409,'Video processing cancelled');child.kill();};signal?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(()=>{failure=new DomainError(503,'Video processing timed out. Try a smaller video.');child.kill();},timeout);timer.unref();
  child.stdout.on('data',b=>{output+=b.toString();if(Buffer.byteLength(output)>262144){failure=new DomainError(400,'Video metadata exceeds the safe limit');child.kill();}});
  child.stderr.on('data',b=>{if(error.length<8192)error+=b.toString().slice(0,8192-error.length);});
  child.once('error',()=>{failure=new DomainError(503,'Video processing tools are unavailable');});
  child.once('close',code=>{clearTimeout(timer);signal?.removeEventListener('abort',stop);if(failure)reject(failure);else if(code!==0)reject(new DomainError(400,'This video could not be safely decoded. Choose a valid MP4, MOV or WebM.'));else resolve(output);});
 });
}
let available;
export function videoToolsReady(){return available??=Promise.all(['ffmpeg','ffprobe'].map(name=>runVideoTool(name,['-version'],{timeout:5000}).then(s=>{const m=s.match(/version\s+n?(\d+)/);return Boolean(m&&Number(m[1])>=6);}))).then(v=>v.every(Boolean)).catch(()=>false);}
