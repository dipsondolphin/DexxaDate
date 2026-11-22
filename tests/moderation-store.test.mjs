import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initAuth,createSession,activeSession} from '../services/auth-store.mjs';
import {accountRestriction} from '../services/moderation-store.mjs';
import {initErasureFence} from '../services/erasure-fence.mjs';

test('restriction deadlines and privacy-only sessions remain enforced independently of token claims',{timeout:5000},()=>{
 const db=new DatabaseSync(':memory:');initAuth(db);
 try{
  db.prepare('INSERT INTO accounts(id,email,password,salt,gender,age) VALUES(?,?,?,?,?,?)').run('owner','owner@example.test','hash','salt','woman',30);
  const member=createSession(db,'owner'),privacy=createSession(db,'owner','Privacy','','privacy');
  const claims=s=>({sub:'owner',sid:s.sid,exp:s.exp});
  assert.throws(()=>activeSession(db,claims(privacy)),/revoked/);
  assert.equal(activeSession(db,claims(privacy),{allowPrivacy:true}).account,'owner');
  db.prepare('INSERT INTO moderation_cases(id,account,report_id,action,reason_code,member_reason,staff_note,created_by,created_role,created_at,until_at,client_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('decision','owner','report','suspend','other','Member reason','Internal note','reviewer','admin',new Date().toISOString(),Date.now()+60000,'request','hash');
  assert.equal(accountRestriction(db,'owner').action,'suspend');assert.throws(()=>activeSession(db,claims(member)),/revoked/);
  // Even the privacy validation endpoint cannot rescue a restricted ordinary session.
  assert.throws(()=>activeSession(db,claims(member),{allowPrivacy:true}),/revoked/);
  assert.equal(activeSession(db,claims(privacy),{allowPrivacy:true}).account,'owner');
  db.prepare("UPDATE moderation_cases SET until_at=? WHERE id='decision'").run(Date.now()-1);assert.equal(accountRestriction(db,'owner'),undefined);
  assert.throws(()=>activeSession(db,claims(privacy)),/revoked/,'Privacy-only sessions never become ordinary sessions after expiry');
  db.prepare("UPDATE moderation_cases SET action='ban',until_at=NULL WHERE id='decision'").run();assert.equal(accountRestriction(db,'owner').action,'ban');
  initErasureFence(db,'auth');db.prepare('INSERT INTO privacy_erasure_receipts VALUES(?,?,?,?)').run('fingerprint','erasure-job',new Date().toISOString(),'owner');
  for(const sql of ["INSERT INTO moderation_notices(account,case_id,title,body,created_at) VALUES('owner','case','title','body','now')","INSERT INTO moderation_access VALUES('hash','owner',0,9999999999999)","INSERT INTO moderation_appeals(id,case_id,account,body,created_at) VALUES('appeal','case','owner','body','now')","UPDATE moderation_cases SET member_reason='Resurrected private data' WHERE id='decision'"] )assert.throws(()=>db.exec(sql),/erased_account_write_denied/);
 }finally{db.close();}
});
