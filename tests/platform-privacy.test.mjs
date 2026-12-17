import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {legacyManifest} from '../scripts/migrate-legacy.mjs';
process.env.TOKEN_SECRET=randomBytes(48).toString('hex');
const {platformPrivacyOrigins}=await import('../services/platform-privacy.mjs');
test('required PostgreSQL participation remains latched after flags are removed',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  process.env.PLATFORM_PRIVACY_ENABLED='true';process.env.PLATFORM_API_URL='http://127.0.0.1:4202';assert.deepEqual(platformPrivacyOrigins(db),{platform:'http://127.0.0.1:4202'});
  delete process.env.PLATFORM_PRIVACY_ENABLED;assert.deepEqual(platformPrivacyOrigins(db),{platform:'http://127.0.0.1:4202'});
  delete process.env.PLATFORM_API_URL;assert.throws(()=>platformPrivacyOrigins(db),e=>e.status===503);
 }finally{db.close();delete process.env.PLATFORM_PRIVACY_ENABLED;delete process.env.PLATFORM_API_URL;}
});
test('read-only migration snapshot keeps signed reversals and rejects deletion-pending owners',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'dexxa-migration-')),member=randomUUID(),award=randomUUID(),invited=randomUUID();let auth;
 try{
  const paths=Object.fromEntries(['auth','membership','referrals'].map(x=>[x,join(folder,x+'.sqlite')]));
  auth=new DatabaseSync(paths.auth);auth.exec('CREATE TABLE accounts(id TEXT,deletion_requested_at TEXT)');auth.prepare('INSERT INTO accounts VALUES(?,NULL)').run(member);
  const m=new DatabaseSync(paths.membership);m.exec('CREATE TABLE memberships(account TEXT,plan TEXT,status TEXT,expires_at TEXT)');m.prepare('INSERT INTO memberships VALUES(?,?,?,?)').run(member,'plus','active','2027-01-01T00:00:00Z');m.close();
  const r=new DatabaseSync(paths.referrals);r.exec('CREATE TABLE credit_ledger(id TEXT,account TEXT,invited TEXT,amount INTEGER,reason TEXT,created_at TEXT,reversal_of TEXT);CREATE TABLE referral_reviews(invited TEXT,status TEXT)');
  r.prepare('INSERT INTO referral_reviews VALUES(?,?)').run(invited,'held');const add=r.prepare('INSERT INTO credit_ledger VALUES(?,?,?,?,?,?,?)');add.run(award,member,invited,100,'referral-profile-80','2026-12-17T00:00:00Z',null);add.run(randomUUID(),member,invited,-100,'referral-reversed','2026-12-17T00:00:01Z',award);r.close();
  const options={authFile:paths.auth,membershipFile:paths.membership,referralsFile:paths.referrals,batchId:randomUUID()},data=legacyManifest(options);
  assert.equal(data.memberships[0].plan,'plus');assert.equal(data.credits.reduce((n,x)=>n+x.amount,0),0);assert(data.credits.every(x=>x.held));
  auth.prepare('UPDATE accounts SET deletion_requested_at=?').run(new Date().toISOString());assert.throws(()=>legacyManifest(options),/deletion-pending/);
 }finally{auth?.close();await rm(folder,{recursive:true,force:true});}
});
