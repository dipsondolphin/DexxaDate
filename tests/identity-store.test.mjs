import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initAuth,createSession,activeSession} from '../services/auth-store.mjs';
import {liveIdentity} from '../services/identity-store.mjs';

test('a verified flag or token claim cannot replace a current live adult identity attestation',()=>{
 const db=new DatabaseSync(':memory:');initAuth(db);
 try{
  db.prepare('INSERT INTO accounts(id,email,password,salt,gender,age,verified) VALUES(?,?,?,?,?,?,1)').run('owner','owner@example.test','password','salt','woman',30);
  const session=createSession(db,'owner'),claims={sub:'owner',sid:session.sid,exp:session.exp,verified:true};
  assert.equal(activeSession(db,claims).verified,0);assert.equal(liveIdentity(db,'owner'),false);
  db.prepare('INSERT INTO identity_attestations VALUES(?,?,?,?,?,?,?,?)').run('owner','attempt','stripe',0,1,'protected-document',new Date().toISOString(),Date.now()+60000);
  assert.equal(activeSession(db,claims).verified,0,'Sandbox evidence cannot grant trust');
  db.prepare("UPDATE identity_attestations SET livemode=1,adult=0 WHERE account='owner'").run();assert.equal(activeSession(db,claims).verified,0);
  db.prepare("UPDATE identity_attestations SET adult=1,valid_until=? WHERE account='owner'").run(Date.now()-1);assert.equal(activeSession(db,claims).verified,0,'Expired evidence cannot grant trust');
  db.prepare("UPDATE identity_attestations SET valid_until=? WHERE account='owner'").run(Date.now()+60000);assert.equal(activeSession(db,claims).verified,1);
  db.prepare("UPDATE accounts SET verified=0 WHERE id='owner'").run();assert.equal(activeSession(db,claims).verified,0,'Explicit revocation takes effect on the next request');
 }finally{db.close();}
});
