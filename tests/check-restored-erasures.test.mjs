import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {checkRestoredErasures} from '../scripts/check-restored-erasures.mjs';

test('detect a missing post-backup erasure receipt even after auth alone was reconciled',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'restore receipts '));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const receipt='INSERT INTO privacy_erasure_receipts VALUES (1,2,3)';
  for(const store of ['current','auth','profiles','relationships','referrals','membership','hospitality']){
    const db=new DatabaseSync(path.join(dir,store+'.sqlite'));
    try{
      db.exec('CREATE TABLE privacy_erasure_receipts(account_hash, job_id, account_ref)');
      if(store!=='profiles')db.exec(receipt);
    }finally{db.close();}
  }
  const reference=path.join(dir,'current.sqlite');
  const report=checkRestoredErasures(dir,reference);
  assert.equal(report.ok,false);
  assert.deepEqual(report.results.filter(r=>r.missing),[{store:'profiles',missing:1}]);
  const db=new DatabaseSync(path.join(dir,'profiles.sqlite'));
  try{db.exec(receipt);}finally{db.close();}
  assert.equal(checkRestoredErasures(dir,reference).ok,true);
  assert.equal(checkRestoredErasures(dir,reference,2).ok,true);
  assert.equal(checkRestoredErasures(dir,reference,'missing QA job').ok,false);
  assert.throws(()=>checkRestoredErasures(dir,path.join(dir,'auth.sqlite')));
  await rm(path.join(dir,'referrals.sqlite'));
  assert.throws(()=>checkRestoredErasures(dir,reference));
});
