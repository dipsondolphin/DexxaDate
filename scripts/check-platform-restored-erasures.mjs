import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
// This verifies/replays the trusted current deletion ledger into a separate,
// isolated PostgreSQL restore. It never uses the ordinary DATABASE_URL fallback.
export async function platformRestoreErasures(referenceAuth,privacy,{apply=false}={}){
 const db=new DatabaseSync(resolve(referenceAuth),{readOnly:true});let rows;
 try{rows=db.prepare('SELECT account_ref,account_hash,job_id FROM privacy_erasure_receipts ORDER BY job_id').all();}finally{db.close();}
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 let pending=0,applied=0;
 for(const r of rows){
  if(!uuid.test(r.account_ref)||!uuid.test(r.job_id)||createHash('sha256').update('solace-account-erasure-v1:'+r.account_ref).digest('hex')!==r.account_hash)throw Error('Invalid trusted erasure receipt');
  if(!await privacy.recoveryCheck(r.account_ref,r.job_id)){
   if(apply){await privacy.erase(r.account_ref,r.job_id);applied++;}
   if(!await privacy.recoveryCheck(r.account_ref,r.job_id))pending++;
  }
 }
 return {ok:pending===0,checked:rows.length,pending,applied,scope:'Isolated restore; retain isolation until every current receipt is satisfied'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let db;
 try{
  const args=process.argv.slice(2);if(!process.env.RESTORED_PLATFORM_DATABASE_URL||!([2,3].includes(args.length))||args[0]!=='--reference-auth'||args.length===3&&args[2]!=='--apply-isolated')throw Error();
  const require=createRequire(new URL('../platform/package.json',import.meta.url)),{Database}=require('./dist/database.js'),{PlatformPrivacy}=require('./dist/privacy.js');
  db=new Database({datasourceUrl:process.env.RESTORED_PLATFORM_DATABASE_URL});
  const result=await platformRestoreErasures(args[1],new PlatformPrivacy(db),{apply:args.includes('--apply-isolated')});console.log(JSON.stringify(result));process.exitCode=result.ok?0:2;
 }catch{console.error('Restore remains unverified. Use a trusted current auth snapshot and private RESTORED_PLATFORM_DATABASE_URL for an isolated restore; resolve outstanding provider/billing cleanup or inconsistent retained data before exposure.');process.exitCode=1;}
 finally{await db?.$disconnect();}
}
