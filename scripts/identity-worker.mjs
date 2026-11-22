import {sign} from '../services/runtime.mjs';
const watch=process.argv.includes('--watch'),origin=process.env.AUTH_URL||'http://127.0.0.1:4101';
let stopping=false;process.on('SIGTERM',()=>{stopping=true;});process.on('SIGINT',()=>{stopping=true;});
do{
 try{const r=await fetch(origin+'/internal/identity/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'identity-worker',scope:'identity-worker'})},body:'{}',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error();const result=await r.json();if(result.processed||!watch)process.stdout.write(JSON.stringify(result)+'\n');}
 catch{process.stderr.write('identity_worker_unavailable\n');if(!watch)process.exitCode=1;}
 if(watch&&!stopping)await new Promise(r=>setTimeout(r,2000));
}while(watch&&!stopping);
