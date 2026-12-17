import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {legacyManifest} from './migrate-legacy.mjs';

// Use consistent copies taken after both previous financial writers froze.
export function checkFrozenSources(membershipFile,referralsFile,activate){
 const files=[membershipFile,referralsFile].map(file=>new DatabaseSync(resolve(file),{readOnly:true}));
 try{
  const [membership,referrals]=files;
  for(const db of files)if(db.prepare('SELECT mode FROM core_financial_runtime WHERE id=1').get()?.mode!=='frozen')throw Error('Both source stores must be frozen');
  if(referrals.prepare('SELECT 1 FROM referral_point_outbox LIMIT 1').get())throw Error('Deliver pending referral movements before switching');
  if(activate&&(membership.prepare("SELECT 1 FROM billing_subscriptions WHERE mode='live' AND status<>'canceled' LIMIT 1").get()||
   membership.prepare("SELECT 1 FROM billing_orders WHERE mode='live' AND (status IN ('preparing','awaiting_payment','needs_review') OR risk_state<>'' OR cleanup_state NOT IN ('none','confirmed') OR (status='closed' AND provider_checkout<>'' AND provider_payment='' AND cleanup_state<>'confirmed')) LIMIT 1").get()||
   membership.prepare("SELECT 1 FROM billing_jobs j JOIN billing_orders o ON o.id=j.order_id WHERE o.mode='live' AND j.status NOT IN ('done','complete','completed') LIMIT 1").get()))throw Error('Legacy live billing has unresolved obligations');
 }finally{files.forEach(db=>db.close());}
}

let db;
if(process.argv[1]&&resolve(process.argv[1])===resolve(import.meta.filename)){
 try{
  const [action,authFile,membershipFile,referralsFile,batchId,applyFlag,...extra]=process.argv.slice(2);
  if(!['activate','rollback'].includes(action)||!batchId||extra.length||applyFlag&&applyFlag!=='--apply'||!process.env.DATABASE_URL)throw Error('Required configuration is missing');
  const activate=action==='activate';
  checkFrozenSources(membershipFile,referralsFile,activate);
  const require=createRequire(new URL('../platform/package.json',import.meta.url));
  const {Database}=require('./dist/database.js'),{FinancialCutover}=require('./dist/financial-cutover.js');
  db=new Database();
  const data=legacyManifest({authFile,membershipFile,referralsFile,batchId});
  console.log(JSON.stringify(await new FinancialCutover(db).switch(data,activate,Boolean(applyFlag))));
 }catch(error){
  const known=['Both source stores must be frozen','Deliver pending referral movements before switching','Legacy live billing has unresolved obligations','The frozen source does not match its import receipt','Staged inventory does not match frozen source','Staged membership changed','Staged credit changed','Map every available subscription product to its exact member tier','Reconcile PostgreSQL live billing before changing authority'];
  console.error(known.includes(error.message)?error.message:'Financial cutover stopped. Supply the private database URL and frozen source copies. See the cutover guide.');
  process.exitCode=1;
 }finally{await db?.$disconnect();}
}
