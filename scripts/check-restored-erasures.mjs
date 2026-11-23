import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const stores=['auth','profiles','relationships','referrals','membership','hospitality'];

// Use a separate, current auth snapshot as the record of completed deletions.
export function checkRestoredErasures(restoredDir, currentAuth) {
  const reference=statSync(currentAuth,{bigint:true});
  const restored=statSync(path.join(restoredDir,'auth.sqlite'),{bigint:true});
  if(reference.dev===restored.dev&&reference.ino===restored.ino)throw new Error('Separate reference required');
  const results=[];
  for(const store of stores){
    const db=new DatabaseSync(':memory:');
    try{
      for(const [alias,file] of [['reference_db',currentAuth],['restored_db',path.join(restoredDir,store+'.sqlite')]]){
        db.prepare('ATTACH DATABASE ? AS '+alias).run(pathToFileURL(path.resolve(file)).href+'?mode=ro');
      }
      const missing=db.prepare(`SELECT COUNT(*) AS n FROM reference_db.privacy_erasure_receipts r
        WHERE NOT EXISTS (SELECT 1 FROM restored_db.privacy_erasure_receipts s
          WHERE s.account_hash=r.account_hash AND s.job_id=r.job_id AND s.account_ref=r.account_ref)`).get().n;
      results.push({store,missing});
    }finally{db.close();}
  }
  return {ok:results.every(row=>row.missing===0),results};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==4)throw new Error('Expected two paths');
    const report=checkRestoredErasures(process.argv[2],process.argv[3]);
    console.log(JSON.stringify(report));
    process.exitCode=report.ok?0:1;
  }catch{
    console.error('Cannot compare receipts. Supply a restored database directory and a separate, current trusted auth snapshot.');
    process.exitCode=2;
  }
}
