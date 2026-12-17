import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {resolve} from 'node:path';

let auth,db;
try{
 const [authFile,requestId,checkId,provider,environment,evidenceFile,...extra]=process.argv.slice(2);
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 if(extra.length||!process.env.DATABASE_URL||!authFile||!uuid.test(requestId??'')||!uuid.test(checkId??'')||!evidenceFile||
  !['DOJAH','SMILE_ID','SUMSUB'].includes(provider)||!['SANDBOX','LIVE'].includes(environment))throw Error();
 auth=new DatabaseSync(resolve(authFile),{readOnly:true});
 const request=auth.prepare(`SELECT r.account FROM privacy_deletion_requests r JOIN privacy_erasure_jobs j ON j.request_id=r.id AND j.account=r.account
  WHERE r.id=? AND r.status IN ('approved','processing','blocked')
  AND NOT EXISTS (SELECT 1 FROM privacy_holds h WHERE h.account=r.account AND h.active=1)`).get(requestId);
 if(!request)throw Error();
 const require=createRequire(new URL('../platform/package.json',import.meta.url));
 const {Database}=require('./dist/database.js'),{ProviderCleanup}=require('./dist/provider-cleanup.js');
 db=new Database();
 const check=await db.verificationCheck.findFirst({where:{id:checkId,memberId:request.account,provider,environment}});
 if(!check)throw Error();
 const file=await stat(evidenceFile);
 if(!file.isFile()||file.size<1||file.size>1048576)throw Error();
 const evidence=createHash('sha256').update(await readFile(evidenceFile)).digest('hex');
 const result=await new ProviderCleanup(db).recordIdentity(check.id,provider,environment,'operator_review',evidence);
 console.log(JSON.stringify(result));
}catch{
 console.error('Provider confirmation stopped. Supply a current reviewed, unheld request, matching provider check and private evidence of completed deletion.');
 process.exitCode=1;
}finally{auth?.close();await db?.$disconnect();}
