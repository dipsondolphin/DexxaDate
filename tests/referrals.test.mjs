import {DatabaseSync} from 'node:sqlite';
import {hotp} from '../services/mfa-crypto.mjs';
import {privateExport} from '../services/privacy-export.mjs';
import {fixtureToken} from './identity-fixture.mjs';
import{test}from'node:test';import assert from'node:assert/strict';import{spawn}from'node:child_process';import{mkdtemp,rm}from'node:fs/promises';import{tmpdir}from'node:os';import path from'node:path';import{randomBytes,createHmac}from'node:crypto';import{fileURLToPath}from'node:url';
import fields from'../shared/profile-fields.json'with{type:'json'};
const root=fileURLToPath(new URL('../',import.meta.url));
test('referrals recover registration and rewards without an invitee session, award once at 80% and preserve privacy',{timeout:65000},async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'solace-referrals-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],stores=[];
 const ports={auth:18511,profiles:18513,relationships:18512,referrals:18514,membership:18515,gateway:18510};
 t.after(async()=>{stores.forEach(db=>db.close());const exits=children.map(c=>c.exitCode!==null||c.signalCode!==null?Promise.resolve():new Promise(resolve=>c.once('exit',resolve)));for(const c of children)c.kill();await Promise.all(exits);await rm(directory,{recursive:true,force:true});});
 async function start(service){const c=spawn(process.execPath,[`services/${service}.mjs`],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,PORT:String(ports[service]),HOST:'127.0.0.1',DB_PATH:path.join(directory,service+'.sqlite'),AUTH_URL:`http://127.0.0.1:${ports.auth}`,PROFILE_URL:`http://127.0.0.1:${ports.profiles}`,RELATIONSHIP_URL:`http://127.0.0.1:${ports.relationships}`,REFERRAL_URL:`http://127.0.0.1:${ports.referrals}`,MEMBERSHIP_URL:`http://127.0.0.1:${ports.membership}`}});children.push(c);let errors='';c.stderr.on('data',v=>errors+=v);for(let i=0;i<80;i++){try{if((await fetch(`http://127.0.0.1:${ports[service]}/health`)).ok)return c;}catch{}if(c.exitCode!==null)throw new Error(errors);await new Promise(r=>setTimeout(r,30));}throw new Error('Service startup failed: '+errors);}
 const legacy=new DatabaseSync(path.join(directory,'referrals.sqlite'));
 legacy.exec(`CREATE TABLE referrals(invited TEXT PRIMARY KEY,inviter TEXT NOT NULL,code TEXT NOT NULL,completion INTEGER NOT NULL DEFAULT 0,qualified_at TEXT,created_at TEXT NOT NULL,checked_at TEXT,CHECK(invited<>inviter));
  CREATE TABLE credit_ledger(id TEXT PRIMARY KEY,account TEXT NOT NULL,invited TEXT NOT NULL UNIQUE,amount INTEGER NOT NULL CHECK(amount=100),reason TEXT NOT NULL,created_at TEXT NOT NULL);
  INSERT INTO referrals VALUES('legacy-invitee','legacy-inviter','LEGACY',80,'2026-01-01','2026-01-01',NULL);
  INSERT INTO credit_ledger(rowid,id,account,invited,amount,reason,created_at)
   VALUES(77,'original-legacy-id','legacy-inviter','legacy-invitee',100,'referral-profile-80','2026-01-01');`);
 legacy.close();
 await start('membership');await start('auth');await start('profiles');await start('relationships');let rewards=await start('referrals'),gateway=await start('gateway');
 const migrated=new DatabaseSync(path.join(directory,'referrals.sqlite'));
 stores.push(migrated);
 assert.equal(migrated.prepare('SELECT rowid FROM credit_ledger WHERE id=?').get('original-legacy-id').rowid,77);
 assert.match(migrated.prepare('SELECT review_ref FROM referrals WHERE invited=?').get('legacy-invitee').review_ref,/^[a-f0-9]{32}$/);
 async function call(route,{token,service='gateway',body,method=body?'POST':'GET'}={}){const r=await fetch(`http://127.0.0.1:${ports[service]}/${service==='gateway'?'api/':''}${route}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,data:await r.json()};}
 const registration={email:'inviter@example.test',password:'a-long-referral-test-password',gender:'woman',age:30};
 const inviter=(await call('auth/register',{body:registration})).data.token;
 const initial=(await call('referrals/me',{token:inviter})).data;assert.equal(initial.balance,0);assert.ok(initial.code);
 assert.equal((await call('auth/register',{body:{...registration,email:'bad@example.test',referralCode:'UNKNOWNCODE123'}})).status,400);
 const inviteeResult=await call('auth/register',{body:{...registration,email:'invited@example.test',referralCode:initial.code}});assert.equal(inviteeResult.status,200);const invitee=inviteeResult.data.token;
 const claims=JSON.parse(Buffer.from(invitee.split('.')[0],'base64url').toString());
 // The invitee can leave before making another request. Attribution is recovered from signup.
 assert.equal((await call('referrals/me',{token:inviter})).data.invited,1);
 // Arbitrary attribution and completion claims in request bodies are ignored.
 await call('referrals/sync',{token:invitee,body:{completion:100,inviter:'attacker'}});
 assert.equal((await call('referrals/me',{token:inviter})).data.invited,1);
 const core=fields.filter(f=>f.core);const details=Object.fromEntries(core.slice(0,13).map(f=>[f.key,f.options?.[0]||'A thoughtful answer']));
 const profile={name:'Invited Member',bio:'A real introduction with enough detail to count.',details,sharedFields:['city','occupation']};
 let saved=await call('profiles/me',{token:invitee,method:'PUT',body:profile});assert.equal(saved.status,200);assert.equal(saved.data.completion.percent,75);
 assert.equal((await call('referrals/me',{token:inviter})).data.balance,0);
 // Save the qualifying profile while the reward service is offline.
 const stopped=new Promise(r=>rewards.once('exit',r));rewards.kill();await stopped;
 profile.details[core[13].key]=core[13].options?.[0]||'Another thoughtful answer';
 saved=await call('profiles/me',{token:invitee,method:'PUT',body:profile});assert.equal(saved.status,200);assert.equal(saved.data.completion.percent,80);
 rewards=await start('referrals');
 let backgroundCredit=[];
 for(let attempt=0;attempt<70&&!backgroundCredit.length;attempt++){
  backgroundCredit=(await call('referrals/history?type=credits',{token:inviter})).data.items;
  if(!backgroundCredit.length)await new Promise(resolve=>setTimeout(resolve,250));
 }
 assert.equal(backgroundCredit[0]?.amount,100,'Worker recovers the reward without a summary refresh or invitee login');
 let balance=(await call('referrals/me',{token:inviter})).data;assert.equal(balance.balance,100);assert.equal(balance.qualified,1);assert.equal(balance.ledger.length,1);
 await Promise.all([call('referrals/sync',{token:invitee,body:{}}),call('referrals/sync',{token:invitee,body:{}})]);
 await call('profiles/me',{token:invitee,method:'PUT',body:profile});
 balance=(await call('referrals/me',{token:inviter})).data;assert.equal(balance.balance,100);assert.equal(balance.ledger.length,1);
 const login=(await call('auth/login',{body:{email:'invited@example.test',password:registration.password}})).data.token;
 await call('referrals/sync',{token:login,body:{referralCode:'some-other-code'}});assert.equal((await call('referrals/me',{token:inviter})).data.invited,1);
 // A second invited account adds another reward; neither side can claim arbitrary amounts.
 const second=(await call('auth/register',{body:{...registration,email:'second@example.test',referralCode:initial.code}})).data.token;
 await call('profiles/me',{token:second,method:'PUT',body:{...profile,credits:99999,completion:{percent:100}}});
 balance=(await call('referrals/me',{token:inviter})).data;assert.equal(balance.balance,200);assert.equal(balance.qualified,2);
 const summary=(await call('referrals/me?summary=1',{token:inviter})).data;
 assert.equal(summary.balance,200);assert.equal(summary.referrals,undefined);
 const histories=await Promise.all(['invitations','credits'].map(type=>call('referrals/history?type='+type,{token:inviter})));
 assert.equal(histories[0].data.items.length,2);assert.equal(histories[1].data.items.reduce((sum,row)=>sum+row.amount,0),summary.balance);
 assert.deepEqual((await call('referrals/history?type=credits',{token:invitee})).data.items,[]);
 assert.equal((await call('referrals/history?before=invalid',{token:inviter})).status,400);
 assert.equal((await call('referrals/me',{token:invitee})).data.balance,0);
 assert.equal((await call('referrals/internal/validate/'+initial.code,{token:inviter})).status,404);
 assert.equal((await call('profiles/internal/completion/x',{token:inviter})).status,404);
 // Optional sensitive answers stay private even in verified-member discovery.
 const signed=payload=>fixtureToken(directory,secret,payload);
 const verified=signed({...claims,verified:true});
 await call('profiles/me',{token:verified,method:'PUT',body:{...profile,details:{...profile.details,race:'Private self-description',allergies:'Private allergy detail'}}});
 const observer=signed({sub:'observer',gender:'man',verified:true,exp:Math.floor(Date.now()/1000)+60});
 const listing=await call('profiles',{token:observer});assert.equal(listing.status,200);const visible=listing.data.find(p=>p.id===claims.sub);assert.ok(visible);assert.equal(visible.details.city,details.city);assert.equal(visible.details.race,undefined);assert.equal(visible.details.allergies,undefined);assert.equal(visible.completion,undefined);
 // Removing information later cannot create or replay a reward.
 await call('profiles/me',{token:invitee,method:'PUT',body:{...profile,details:{},sharedFields:[]}});
 assert.equal((await call('referrals/me',{token:inviter})).data.balance,200);

 const authDb=new DatabaseSync(path.join(directory,'auth.sqlite'));
 const relDb=new DatabaseSync(path.join(directory,'relationships.sqlite'));
 const rewardDb=new DatabaseSync(path.join(directory,'referrals.sqlite'));
 stores.push(authDb,relDb,rewardDb);
 const subject=token=>JSON.parse(Buffer.from(token.split('.')[0],'base64url')).sub;
 const staff=async(name,role)=>{
  const registered=await call('auth/register',{body:{...registration,email:name+'@example.test'}});
  const id=subject(registered.data.token);
  const factor=await call('auth/mfa/setup',{token:registered.data.token,body:{password:registration.password}});
  assert.equal(factor.status,200);
  relDb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(id,role,new Date().toISOString());
  return{id,unconfirmed:registered.data.token,token:signed({sub:id,mfa:true}),secret:factor.data.secret};
 };
 const admin=await staff('referral-admin','admin'),security=await staff('referral-security','security');
 const route='referrals/staff/rewards';
 assert.equal((await call(route,{token:inviter})).status,403);
 assert.equal((await call(route,{token:admin.unconfirmed})).status,403);
 const award=histories[0].data.items.find(row=>row.reference===claims.sub.slice(0,8));
 assert.equal(award.rewardStatus,'awarded');assert.match(award.reviewReference,/^[a-f0-9]{32}$/);
 const target=route+'/'+award.reviewReference;
 assert.equal((await call(target,{token:security.token})).data.rewardStatus,'awarded');
 const hold=await call(target+'/hold',{token:security.token,body:{reason:'duplicate_account',version:0}});
 assert.equal(hold.status,200);assert.equal(hold.data.rewardStatus,'held');
 assert.equal((await call(target+'/release',{token:security.token,body:{reason:'cleared',version:0}})).status,409);
 assert.equal((await call('referrals/me',{token:inviter})).data.balance,200,'A hold leaves the original award intact');

 const proof={version:1,reason:'duplicate_account',password:registration.password,code:'invalid-code'};
 assert.equal((await call(target+'/reverse',{token:security.token,body:proof})).status,403);
 assert.equal((await call(target+'/reverse',{token:admin.token,body:proof})).status,403);
 assert.equal(authDb.prepare('SELECT failures FROM mfa_failures WHERE account=?').get(admin.id).failures,1);
 const currentCode=hotp(admin.secret,Math.floor(Date.now()/30000));
 const reversed=await Promise.all([0,1].map(()=>call(target+'/reverse',{token:admin.token,body:{...proof,code:currentCode}})));
 assert.equal(reversed.filter(response=>response.status===200).length,1);
 assert.ok(reversed.every(response=>[200,403,409].includes(response.status)));
 assert.equal((await call(target+'/release',{token:admin.token,body:{reason:'cleared',version:2}})).status,409);
 assert.equal(rewardDb.prepare('SELECT count(*) n FROM credit_ledger WHERE invited=? AND amount=-100').get(claims.sub).n,1);
 const linked=rewardDb.prepare(`SELECT d.amount AS debit,a.amount AS original FROM credit_ledger d
  JOIN credit_ledger a ON a.id=d.reversal_of WHERE d.invited=?`).get(claims.sub);
 assert.deepEqual({...linked},{debit:-100,original:100});
 const after=await call('referrals/me',{token:inviter});
 assert.equal(after.data.balance,100);
 assert.equal(after.data.reversed,1);
 assert.equal(after.data.qualified,1);
 assert.equal(after.data.referrals.find(row=>row.reviewReference===award.reviewReference).rewardStatus,'reversed');
 const activity=await call('referrals/history?type=credits',{token:inviter});
 assert.deepEqual(activity.data.items.map(row=>row.amount),[-100,100,100]);
 const audit=await call(target,{token:security.token});
 assert.deepEqual(audit.data.events.map(event=>event.action),['reverse','hold']);
 assert.ok(!JSON.stringify(audit.data).includes(subject(inviter)));
 assert.ok(!JSON.stringify(after.data).includes('duplicate_account'));
 const exported=privateExport(rewardDb,'referrals',subject(inviter));
 assert.equal(exported.datasets.credits.reduce((total,row)=>total+row.amount,0),100);
 assert.ok(!JSON.stringify(exported).includes(admin.id));
 assert.ok(!JSON.stringify(exported).includes('duplicate_account'));

 // Pending holds must block awards even after the real profile qualifies.
 const third=(await call('auth/register',{body:{...registration,email:'third@example.test',referralCode:initial.code}})).data.token;
 const pending=(await call('referrals/me',{token:inviter})).data.referrals.find(row=>row.reference===subject(third).slice(0,8));
 const pendingRoute=route+'/'+pending.reviewReference;
 assert.equal((await call(pendingRoute+'/hold',{token:security.token,body:{reason:'reward_manipulation',version:0}})).status,200);
 await call('profiles/me',{token:third,method:'PUT',body:profile});
 assert.equal((await call('referrals/me',{token:inviter})).data.balance,100);
 assert.equal((await call(pendingRoute+'/reverse',{token:admin.token,body:proof})).status,409);
 const released=await call(pendingRoute+'/release',{token:security.token,body:{reason:'cleared',version:1}});
 assert.equal(released.status,200);
 assert.equal(released.data.rewardStatus,'awarded');
 assert.equal((await call('referrals/me',{token:inviter})).data.balance,200);
 // Security can flag volume for review without touching existing balances.
 for(const name of ['fourth','fifth']){
  const joined=await call('register',{service:'auth',body:{...registration,email:name+'@example.test',referralCode:initial.code}});
  assert.equal(joined.status,200,JSON.stringify(joined.data));
 }
 // Start a fresh gateway after the background polling and review requests filled its local test IP bucket.
 const gatewayExit=new Promise(resolve=>gateway.once('exit',resolve));
 gateway.kill();await gatewayExit;gateway=await start('gateway');
 const volumeResponse=await call('referrals/me',{token:inviter});
 assert.equal(volumeResponse.status,200,JSON.stringify(volumeResponse.data));
 const highVolume=volumeResponse.data;
 assert.equal(highVolume.invited,5);
 assert.equal(highVolume.balance,200);
 const activityQueue=await call(route+'?view=activity',{token:security.token});
 assert.equal(activityQueue.status,200,JSON.stringify(activityQueue.data));
 assert.equal(activityQueue.data.items.length,5);
 await call('profiles/me',{token:invitee,method:'PUT',body:profile});
 const exit=new Promise(resolve=>rewards.once('exit',resolve));rewards.kill();await exit;
 rewards=await start('referrals');
 await call('referrals/sync',{token:invitee,body:{}});
 assert.equal((await call('referrals/me',{token:inviter})).data.balance,200);
});
