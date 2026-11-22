import {sign} from '../services/runtime.mjs';
const watch=process.argv.includes('--watch'),origin=process.env.AUTH_URL||'http://127.0.0.1:4101';
let stopping=false;process.on('SIGTERM',()=>{stopping=true;});process.on('SIGINT',()=>{stopping=true;});
do{
 try{
  const response=await fetch(origin+'/internal/privacy/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'erasure-worker',scope:'privacy-worker'})},body:'{}',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('privacy_worker_http_'+response.status);const result=await response.json();if(result.processed||!watch)process.stdout.write(JSON.stringify(result)+'\n');
 }catch(error){process.stderr.write((/^privacy_worker_http_\d+$/.test(error.message)?error.message:'privacy_worker_unavailable')+'\n');if(!watch)process.exitCode=1;}
 if(watch&&!stopping)await new Promise(resolve=>setTimeout(resolve,2000));
}while(watch&&!stopping);
