import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const stores=['auth','profiles','relationships','referrals','membership','hospitality'];

// Use a separate, current auth snapshot as the record of completed deletions.
export function checkRestoredErasures(restoredDir, currentAuth, requiredJob) {
  const reference=statSync(currentAuth,{bigint:true});
  const restored=statSync(path.join(restoredDir,'auth.sqlite'),{bigint:true});
  if(reference.dev===restored.dev&&reference.ino===restored.ino)throw new Error('Separate reference required');
  const results=[];
  let requiredReceiptFound;
  for(const store of stores){
    const db=new DatabaseSync(':memory:');
    try{
      for(const [alias,file] of [['reference_db',currentAuth],['restored_db',path.join(restoredDir,store+'.sqlite')]]){
        db.prepare('ATTACH DATABASE ? AS '+alias).run(pathToFileURL(path.resolve(file)).href+'?mode=ro');
      }
      if(requiredJob !== undefined && store==='auth'){
        requiredReceiptFound=Boolean(db.prepare('SELECT 1 FROM reference_db.privacy_erasure_receipts WHERE job_id=?').get(requiredJob));
      }
      const missing=db.prepare(`SELECT COUNT(*) AS n FROM reference_db.privacy_erasure_receipts r
        WHERE NOT EXISTS (SELECT 1 FROM restored_db.privacy_erasure_receipts s
          WHERE s.account_hash=r.account_hash AND s.job_id=r.job_id AND s.account_ref=r.account_ref)`).get().n;
      results.push({store,missing});
    }finally{db.close();}
  }
  return {ok:requiredReceiptFound!==false && results.every(row=>row.missing===0),results,
    ...(requiredJob===undefined?{}:{requiredReceiptFound})};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==4 && !(process.argv.length===6 && process.argv[4]==='--require-job' && process.argv[5].trim()))throw new Error('Invalid arguments');
    const report=checkRestoredErasures(process.argv[2],process.argv[3],process.argv[5]);
    console.log(JSON.stringify(report));
    process.exitCode=report.ok?0:1;
  }catch{
    console.error('Supply a restored database directory and a separate, current trusted auth snapshot, optionally followed by --require-job JOB_ID.');
    process.exitCode=2;
  }
}
