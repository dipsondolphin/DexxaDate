import {createServer} from 'node:http';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {seal,pageAAD,digest} from '../services/export-snapshot.mjs';
import {accountFingerprint} from '../services/erasure-fence.mjs';
// Contract fixture; PostgreSQL erasure itself is exercised by the Nest suite.
export async function platformPrivacyFixture(secret,authOrigin){
 const snapshots=new Map(),erased=new Map();
 const signed=data=>{const b=Buffer.from(JSON.stringify({...data,exp:Math.floor(Date.now()/1000)+60})).toString('base64url');return 'Bearer '+b+'.'+createHmac('sha256',secret).update(b).digest('base64url');};
 const server=createServer(async(req,res)=>{try{
  const [b,s]=(req.headers.authorization??'').replace(/^Bearer /,'').split('.'),mac=createHmac('sha256',secret).update(b??'').digest(),actual=Buffer.from(s??'','base64url');
  if(actual.length!==mac.length||!timingSafeEqual(actual,mac))throw Error();const a=JSON.parse(Buffer.from(b,'base64url'));if(a.exp<=Date.now()/1000)throw Error();
  let result;
  if(req.url==='/internal/privacy-erasure/check'&&a.scope==='privacy-erasure-check')result={service:'platform',ready:true};
  else{
   const isExport=req.url==='/internal/privacy-export/snapshot',kind=isExport?'exports':'privacy',scope=isExport?'export-participant':'erasure-participant';
   if(a.sub!==(isExport?'export-coordinator':'privacy-coordinator')||a.scope!==(isExport?'export-snapshot':'privacy-erasure'))throw Error();
   const permit=await fetch(authOrigin+'/internal/'+kind+'/permit',{method:'POST',headers:{'Content-Type':'application/json',Authorization:signed({sub:'platform-service',scope})},body:JSON.stringify({job:a.job,account:a.account,lease:a.lease,service:'platform'})});if(!permit.ok)throw Error();
   if(isExport){let text='';for await(const c of req)text+=c;const body=JSON.parse(text),p=await permit.json();
    if(!snapshots.has(a.job)){const raw=Buffer.from(JSON.stringify({type:'record',service:'platform',dataset:'accountData',data:{table:'verification',member:a.account,tier:'CONTACT'}})+'\n');
     snapshots.set(a.job,{summary:{service:'platform',account:a.account,job:a.job,snapshotAt:new Date().toISOString(),expiresAt:p.expiresAt,datasets:{accountData:1},pages:1,bytes:raw.length,records:1},page:{index:0,hash:digest(raw),bytes:raw.length,records:1,payload:seal(gzipSync(raw),body.key,pageAAD(a.job,'platform',0)).toString('base64')}});}
    result=snapshots.get(a.job);if(body.page!==0)result={summary:result.summary,page:null};
   }else{result=erased.get(a.account)??{service:'platform',job:a.job,accountHash:accountFingerprint(a.account),erased:true,erasedAt:new Date().toISOString()};erased.set(a.account,result);}
  }
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));
 }catch{res.writeHead(403,{'Content-Type':'application/json'});res.end('{}');}});
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 return {origin:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(ok=>server.close(ok)),erased};
}
