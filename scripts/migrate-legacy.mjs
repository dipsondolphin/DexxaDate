import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// Use coordinated, quiesced private backup copies. This command stages data;
// it does not freeze running services, renew subscriptions or change authority.
export function legacyManifest({authFile,membershipFile,referralsFile,batchId}){
 const databases=[];
 try{
  const open=file=>{const db=new DatabaseSync(resolve(file),{readOnly:true});databases.push(db);db.exec('BEGIN');return db;};
  const auth=open(authFile),membership=open(membershipFile),referrals=open(referralsFile);
  const owner=auth.prepare('SELECT 1 FROM accounts WHERE id=? AND deletion_requested_at IS NULL');
  const memberships=membership.prepare('SELECT account,plan,status,expires_at FROM memberships ORDER BY account LIMIT 1001').all().map(row=>({memberId:row.account,plan:row.plan,status:row.status==='active'?'active':'inactive',expiresAt:new Date(row.expires_at).toISOString()}));
  const credits=referrals.prepare("SELECT l.id,l.account,l.amount,l.reason,l.created_at,l.reversal_of,CASE WHEN v.status='held' THEN 1 ELSE 0 END AS held FROM credit_ledger l LEFT JOIN referral_reviews v ON v.invited=l.invited ORDER BY l.id LIMIT 5001").all().map(row=>({sourceId:row.id,memberId:row.account,amount:row.amount,reason:row.reason,recordedAt:new Date(row.created_at).toISOString(),reversalOf:row.reversal_of,held:Boolean(row.held)}));
  if([...new Set([...memberships,...credits].map(row=>row.memberId))].some(id=>!owner.get(id)))throw Error('Source contains an unknown or deletion-pending account. Reconcile the trusted snapshots first.');
  return {version:1,batchId,memberships,credits};
 }finally{for(const db of databases)db.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let db;
 try{
  const args=process.argv.slice(2),apply=args.includes('--apply-staged'),options={};
  for(let i=0;i<args.length;i++){if(args[i]==='--apply-staged')continue;if(!['--auth-db','--membership-db','--referrals-db','--batch'].includes(args[i])||!args[i+1]||args[i+1].startsWith('--')||options[args[i]])throw Error('Invalid migration arguments');options[args[i]]=args[++i];}
  if(!options['--auth-db']||!options['--membership-db']||!options['--referrals-db']||!options['--batch']||!process.env.DATABASE_URL)throw Error('Required private configuration missing');
  const require=createRequire(new URL('../platform/package.json',import.meta.url)),{Database}=require('./dist/database.js'),{LegacyMigration}=require('./dist/legacy-migration.js');
  db=new Database();const data=legacyManifest({authFile:options['--auth-db'],membershipFile:options['--membership-db'],referralsFile:options['--referrals-db'],batchId:options['--batch']});
  console.log(JSON.stringify(await new LegacyMigration(db).run(data,apply)));
 }catch{console.error('Migration stopped. Supply private DATABASE_URL, coordinated backup paths via --auth-db/--membership-db/--referrals-db and a UUID --batch. Default is dry-run; --apply-staged imports without switching authority. Reconcile source conflicts and erased accounts before retrying.');process.exitCode=1;}
 finally{await db?.$disconnect();}
}
