// Test-owned databases only. No runtime verification bypass exists.
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import path from 'node:path';
import {initAuth,createSession} from '../services/auth-store.mjs';
export function fixtureToken(directory,secret,claims){
 let payload={...claims};
 if(!claims.scope){
  const db=new DatabaseSync(path.join(directory,'auth.sqlite'));initAuth(db);
  try{
   const old=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);
   if(!old)db.prepare('INSERT INTO accounts(id,email,password,salt,gender,age,verified,referral_code) VALUES(?,?,?,?,?,?,?,?)').run(claims.sub,claims.sub+'@fixture.test','00'.repeat(64),'00'.repeat(16),claims.gender||'woman',30,Number(Boolean(claims.verified)),claims.referralCode||null);
   else db.prepare('UPDATE accounts SET verified=? WHERE id=?').run(Number(Boolean(claims.verified)),claims.sub);
   if(claims.verified)db.prepare("INSERT INTO identity_attestations VALUES(?,?,'stripe',1,1,?,?,?) ON CONFLICT(account) DO UPDATE SET valid_until=excluded.valid_until").run(claims.sub,'test-owned-attestation-'+claims.sub,'fixture-document-'+claims.sub,new Date().toISOString(),Date.now()+86400000);
   if(claims.mfa)db.prepare("INSERT INTO mfa_factors(account,secret,enabled) VALUES(?,'test-owned-fixture',1) ON CONFLICT(account) DO UPDATE SET enabled=1").run(claims.sub);
   const session=createSession(db,claims.sub,'Integration fixture',claims.mfa?'totp':'');payload={...payload,sid:session.sid,exp:session.exp};
  }finally{db.close();}
 }
 payload.exp??=Math.floor(Date.now()/1000)+900;
 const body=Buffer.from(JSON.stringify(payload)).toString('base64url');return body+'.'+createHmac('sha256',secret).update(body).digest('base64url');
}
