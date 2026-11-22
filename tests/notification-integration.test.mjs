import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {notificationNotice} from '../services/notification-store.mjs';
import {privateExport} from '../services/privacy-export.mjs';
async function system(t,base){
 const root=await mkdtemp(path.join(tmpdir(),'solace-notification-api-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],stores=[],ports={gateway:base,auth:base+1,relationships:base+2,web:base+8},url='http://127.0.0.1:'+(base+8);
 t.after(async()=>{stores.forEach(db=>db.close());const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-notification-api-'));await rm(root,{recursive:true,force:true});});
 async function start(name){const c=spawn(process.execPath,[name==='web'?'server.mjs':`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,NOTIFICATION_ENCRYPTION_KEY:key,NOTIFICATION_EMAIL_MODE:'local',NOTIFICATION_PUBLIC_URL:url,AUTH_EMAIL_KEY:key,HOST:'127.0.0.1',PORT:String(ports[name]),WEB_PORT:String(ports.web),DB_PATH:path.join(root,name+'.sqlite'),AUTH_URL:'http://127.0.0.1:'+ports.auth,RELATIONSHIP_URL:'http://127.0.0.1:'+ports.relationships,GATEWAY_URL:'http://127.0.0.1:'+ports.gateway,CALLS_MODE:'off',IDENTITY_MODE:'off',BILLING_MODE:'off'}});children.push(c);let error='';c.stderr.on('data',v=>error+=v);for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+ports[name]+(name==='web'?'/':'/health'))).ok)return c;}catch{}if(c.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Service not ready');}
 const authProcess=await start('auth');let relationshipProcess=await start('relationships');await start('gateway');await start('web');const open=name=>{const db=new DatabaseSync(path.join(root,name+'.sqlite'));stores.push(db);return db;},db=open('relationships'),auth=open('auth');
 const woman=fixtureToken(root,secret,{sub:'notice-woman',gender:'woman',verified:true}),man=fixtureToken(root,secret,{sub:'notice-man',gender:'man',verified:true}),stranger=fixtureToken(root,secret,{sub:'notice-stranger',gender:'man',verified:true}),staff=fixtureToken(root,secret,{sub:'notice-reviewer',mfa:true}),support=fixtureToken(root,secret,{sub:'notice-support',mfa:true}),nonMfa=fixtureToken(root,secret,{sub:'notice-reviewer'});
 db.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES('notice-thread','notice-woman','notice-man','accepted')").run();db.prepare("INSERT INTO staff_members VALUES('notice-reviewer','admin','now'),('notice-support','support','now')").run();
 async function call(route,token=woman,body,method=body?'POST':'GET'){const r=await fetch(url+'/api/relationships/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:r.status,data:await r.json()};}
 auth.prepare('UPDATE accounts SET email_verified=1').run();
 const settings=()=>call('notification-preferences');
 const save=async(token=woman,extra={})=>{const current=(await call('notification-preferences',token)).data;return call('notification-preferences',token,{...current,...extra,consent:true,noticeVersion:notificationNotice},'PUT');};
 const ticket=(token=woman,subject='Fictional private ticket')=>call('support/tickets',token,{category:'technical',subject,body:'PRIVATE TICKET BODY SHOULD NEVER APPEAR IN EMAIL'});
 async function authCall(route,token=woman){const r=await fetch(url+'/api/auth/'+route,{headers:{Authorization:'Bearer '+token}});return{status:r.status,data:await r.json()};}
 const worker=fixtureToken(root,secret,{sub:'notification-worker',scope:'notification-worker'});
 async function run(){const r=await fetch('http://127.0.0.1:'+ports.relationships+'/internal/notifications/run',{method:'POST',headers:{Authorization:'Bearer '+worker,'Content-Type':'application/json'},body:'{}'});return{status:r.status,data:await r.json()};}
 return{root,secret,key,ports,url,db,auth,woman,man,stranger,staff,support,nonMfa,call,settings,save,ticket,authCall,run,worker,authProcess,async restart(){const done=new Promise(r=>relationshipProcess.once('exit',r));relationshipProcess.kill();await done;relationshipProcess=await start('relationships');}};
}

test('optional notification delivery defaults off, captures only new opted-in events and protects local previews',{timeout:60000},async t=>{
 const s=await system(t,21500);assert.equal((await s.settings()).data.emailEnabled,false);await s.ticket();assert.equal(s.db.prepare('SELECT count(*) n FROM notification_outbox').get().n,0);let p=(await s.settings()).data;assert.equal((await s.call('notification-preferences',s.woman,{...p,emailEnabled:true,emailSupport:true,consent:false},'PUT')).status,400);assert.equal((await s.save(s.woman,{emailEnabled:true,emailSupport:true})).status,200);assert.equal((await s.call('notification-preferences',s.woman,{...p,consent:true},'PUT')).status,409);assert.equal(s.db.prepare('SELECT count(*) n FROM notification_outbox').get().n,0);
 await s.ticket();const job=s.db.prepare('SELECT * FROM notification_outbox').get();assert.equal(job.status,'queued');const run=await s.run();assert.equal(run.status,200,JSON.stringify(run.data));assert.equal(run.data.status,'preview');const own=await s.authCall('notification-delivery/'+job.id+'/preview');assert.equal(own.status,200,JSON.stringify(own.data));assert.ok(own.data.text.includes('No message text'));assert.ok(!JSON.stringify(own).includes('PRIVATE TICKET BODY'));assert.ok(!JSON.stringify(own).includes('notice-woman@fixture.test'));assert.equal((await s.authCall('notification-delivery/'+job.id+'/preview',s.stranger)).status,404);assert.equal((await s.call('notification-deliveries',s.stranger)).data.items.length,0);assert.equal((await s.call('notification-deliveries',s.worker)).status,403);assert.equal((await s.run()).data.processed,false);assert.equal(s.auth.prepare('SELECT count(*) n FROM notification_mail_receipts').get().n,1);
 await s.restart();assert.equal((await s.call('notification-deliveries')).data.items[0].status,'preview');assert.equal((await s.authCall('notification-delivery/'+job.id+'/preview')).status,200);
});

test('social mutes change bell counts without removing history, and grouped/read updates cancel optional sends',{timeout:60000},async t=>{
 const s=await system(t,21510);await s.save(s.man,{emailEnabled:true,emailMessages:true});await s.call('connections/notice-thread/messages',s.woman,{text:'PRIVATE MESSAGE ONE',clientId:randomUUID()});await s.call('connections/notice-thread/messages',s.woman,{text:'PRIVATE MESSAGE TWO',clientId:randomUUID()});assert.equal(s.db.prepare('SELECT count(*) n FROM notification_outbox').get().n,1);let inbox=(await s.call('notifications?category=messages',s.man)).data;assert.equal(inbox.unread,2);assert.equal(inbox.items.length,2);await s.save(s.man,{messageAlerts:false});inbox=(await s.call('notifications',s.man)).data;assert.equal(inbox.unread,0);assert.equal(inbox.totalUnread,2);assert.equal(inbox.items[0].silent,true);assert.ok(!JSON.stringify(inbox).includes('PRIVATE MESSAGE'));
 await s.ticket(s.man);
 const filtered=(await s.call('notifications?category=messages&unread=1',s.man)).data;
 const summary=(await s.call('notifications/summary',s.man)).data;
 assert.deepEqual(summary,{unread:filtered.unread,totalUnread:filtered.totalUnread,categoryUnread:filtered.categoryUnread});
 assert.equal(summary.items,undefined);assert.equal((await s.call('notifications/summary',s.woman)).data.categoryUnread.messages,undefined);
 assert.ok(filtered.items.length>0);assert.ok(filtered.items.every(item=>item.category==='messages'&&item.read_at===null));
 assert.equal(filtered.categoryUnread.support,1);assert.equal(filtered.categoryUnread.messages,filtered.items.length);
 await s.call('notifications/read-all',s.man,{through:filtered.items[0].id,category:'messages'});
 inbox=(await s.call('notifications',s.man)).data;assert.equal(inbox.totalUnread,1);
 assert.equal((await s.call('notifications/summary',s.man)).data.totalUnread,1);
 assert.deepEqual(inbox.categoryUnread,{support:1});
 assert.deepEqual((await s.call('notifications?category=messages&unread=1',s.man)).data.items,[]);
 assert.equal(s.db.prepare('SELECT status FROM notification_outbox').get().status,'cancelled');assert.equal((await s.run()).data.processed,false);assert.equal((await s.call('notifications?category=bad',s.man)).status,400);
});

test('quiet hours defer without consuming attempts, opt-out cancels pending jobs and unconfirmed addresses block retries',{timeout:60000},async t=>{
 const s=await system(t,21520),d=new Date(),minute=d.getUTCHours()*60+d.getUTCMinutes();await s.save(s.woman,{emailEnabled:true,emailSupport:true,quietEnabled:true,quietStart:(minute+1430)%1440,quietEnd:(minute+10)%1440,timeZone:'UTC'});await s.ticket();assert.equal((await s.run()).data.quiet,true);let job=s.db.prepare('SELECT * FROM notification_outbox').get();assert.equal(job.attempts,0);assert.equal(job.last_error,'quiet_hours');await s.save(s.woman,{quietEnabled:false});s.db.prepare('UPDATE notification_outbox SET next_attempt=0').run();s.auth.prepare("UPDATE accounts SET email_verified=0 WHERE id='notice-woman'").run();assert.equal((await s.run()).data.status,'blocked');assert.equal((await s.call('notification-deliveries/'+job.id+'/retry',s.stranger,{})).status,404);s.auth.prepare("UPDATE accounts SET email_verified=1 WHERE id='notice-woman'").run();assert.equal((await s.call('notification-deliveries/'+job.id+'/retry',s.woman,{})).status,200);assert.equal((await s.run()).data.status,'preview');
 await s.ticket();await s.save(s.woman,{emailEnabled:false});const pending=s.db.prepare("SELECT * FROM notification_outbox WHERE status='cancelled'").get();assert.ok(pending);assert.equal((await s.run()).data.processed,false);
});

test('leases recover after interruption, blocks suppress social delivery and authority outages defer safely',{timeout:60000},async t=>{
 const s=await system(t,21530);await s.save(s.woman,{emailEnabled:true,emailSupport:true});await s.ticket();let job=s.db.prepare('SELECT * FROM notification_outbox').get();s.db.prepare("UPDATE notification_outbox SET status='leased',lease_hash='old-worker',lease_until=1").run();
 await s.restart();
 assert.equal((await s.run()).data.status,'retry');
 assert.equal(s.db.prepare('SELECT attempts FROM notification_outbox WHERE id=?').get(job.id).attempts,0);
 assert.equal((await s.run()).data.status,'preview');await s.save(s.man,{emailEnabled:true,emailMessages:true});await s.call('connections/notice-thread/messages',s.woman,{text:'PRIVATE BODY',clientId:randomUUID()});await s.call('connections/notice-thread/block',s.man,{});assert.equal(s.db.prepare("SELECT status FROM notification_outbox WHERE category='messages'").get().status,'cancelled');
 await s.ticket();const done=new Promise(r=>s.authProcess.once('exit',r));s.authProcess.kill();await done;assert.equal((await s.run()).data.deferred,true);const queued=s.db.prepare("SELECT * FROM notification_outbox WHERE status='queued'").get();assert.equal(queued.last_error,'authority_unavailable');assert.equal(queued.attempts,0);
});

test('delivery operations require role/MFA; exports omit leases, recipient addresses and provider secrets',{timeout:60000},async t=>{
 const s=await system(t,21540);await s.save(s.woman,{emailEnabled:true,emailSupport:true});await s.ticket();s.auth.prepare("UPDATE accounts SET email_verified=0 WHERE id='notice-woman'").run();await s.run();for(const token of [s.man,s.nonMfa])assert.equal((await s.call('staff/notification-delivery',token)).status,403);assert.equal((await s.call('staff/notification-delivery',s.support)).status,200);const job=s.db.prepare('SELECT * FROM notification_outbox').get();assert.equal((await s.call('staff/notification-deliveries/'+job.id+'/retry',s.staff,{})).status,400);assert.equal((await s.call('staff/notification-deliveries/'+job.id+'/retry',s.staff,{note:'Confirmed fictional account requested a retry.'})).status,200);s.auth.prepare("UPDATE accounts SET email_verified=1 WHERE id='notice-woman'").run();await s.run();const previous=process.env.NOTIFICATION_ENCRYPTION_KEY;process.env.NOTIFICATION_ENCRYPTION_KEY=s.key;try{const a=privateExport(s.auth,'auth','notice-woman'),r=privateExport(s.db,'relationships','notice-woman');assert.equal(a.datasets.optionalEmailPreviews.length,1);assert.ok(r.datasets.notificationChoiceHistory.length);assert.ok(!JSON.stringify(r).includes('lease_hash'));assert.ok(!JSON.stringify(a.datasets.optionalEmailPreviews).includes('notice-woman@fixture.test'));assert.ok(!JSON.stringify(a).includes('PRIVATE TICKET BODY'));}finally{if(previous===undefined)delete process.env.NOTIFICATION_ENCRYPTION_KEY;else process.env.NOTIFICATION_ENCRYPTION_KEY=previous;}
 s.db.prepare('UPDATE notification_outbox SET expires_at=1 WHERE id=?').run(job.id);assert.equal((await s.authCall('notification-delivery/'+job.id+'/preview',s.man)).status,404);
});


test('expired leases reconcile the final receipt and stop uncertain handoffs after read or expiry',{timeout:60000},async t=>{
 const s=await system(t,21550);
 await s.save(s.woman,{emailEnabled:true,emailSupport:true});
 const receipt=s.auth.prepare(`INSERT INTO notification_mail_receipts
  (id,account,category,mode,status,email_hash,created_at,expires_at,attempts,retry_at)
  VALUES(?,?,'support','resend',?,'fixture-only',?,?,?,?)`);
 const lease=s.db.prepare("UPDATE notification_outbox SET status='leased',lease_hash='interrupted-lease',lease_until=1,attempts=? WHERE id=?");
 const current=id=>s.db.prepare('SELECT * FROM notification_outbox WHERE id=?').get(id);
 async function newJob(){
  assert.equal((await s.ticket()).status,200);
  return s.db.prepare('SELECT * FROM notification_outbox ORDER BY rowid DESC LIMIT 1').get();
 }
 // The broker actually saves a preview while the source has no acknowledgement.
 const local=await newJob();
 const originalLease=randomBytes(32).toString('base64url');
 const hash=createHash('sha256').update(originalLease).digest('hex');
 s.db.prepare("UPDATE notification_outbox SET status='leased',lease_hash=?,lease_until=? WHERE id=?")
  .run(hash,Date.now()+60000,local.id);
 const brokerToken=fixtureToken(s.root,s.secret,{sub:'notification-worker',scope:'notification-delivery'});
 const response=await fetch('http://127.0.0.1:'+s.ports.auth+'/internal/notification-delivery',{
  method:'POST',headers:{Authorization:'Bearer '+brokerToken,'Content-Type':'application/json'},
  body:JSON.stringify({jobId:local.id,lease:originalLease}),
 });
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{status:'preview',attempts:1});
 assert.equal(current(local.id).status,'leased');
 s.db.prepare('UPDATE notification_outbox SET lease_until=1 WHERE id=?').run(local.id);
 await s.restart();
 assert.equal((await s.run()).data.status,'preview');
 assert.equal(current(local.id).attempts,1);
 assert.equal((await s.authCall('notification-delivery/'+local.id+'/preview')).status,200);

 const accepted=await newJob();
 lease.run(6,accepted.id);
 receipt.run(accepted.id,accepted.account,'accepted',accepted.created_at,accepted.expires_at,6,0);
 s.db.prepare('UPDATE notification_outbox SET expires_at=? WHERE id=?').run(Date.now()-1000,accepted.id);
 s.db.prepare('UPDATE notifications SET read_at=? WHERE id=?').run(new Date().toISOString(),accepted.notification_id);
 await s.restart();
 assert.equal((await s.run()).data.status,'accepted');
 assert.equal(current(accepted.id).attempts,6);
 assert.equal((await s.call('notification-deliveries')).data.items[0].status,'accepted');

 const uncertain=await newJob();
 lease.run(1,uncertain.id);
 const waitUntil=Date.now()+600000;
 receipt.run(uncertain.id,uncertain.account,'sending',uncertain.created_at,uncertain.expires_at,1,waitUntil);
 assert.equal((await s.run()).data.status,'retry');
 assert.equal(current(uncertain.id).next_attempt,waitUntil);
 assert.equal((await s.run()).data.processed,false);
 s.db.prepare('UPDATE notifications SET read_at=? WHERE id=?').run(new Date().toISOString(),uncertain.notification_id);
 const stopped=current(uncertain.id);
 assert.equal(stopped.status,'failed');
 assert.equal(stopped.last_error,'handoff_unconfirmed');

 const expired=await newJob();
 lease.run(6,expired.id);
 receipt.run(expired.id,expired.account,'sending',expired.created_at,expired.expires_at,6,0);
 s.db.prepare('UPDATE notification_outbox SET expires_at=? WHERE id=?').run(Date.now()-1000,expired.id);
 assert.equal((await s.run()).data.status,'failed');
 assert.equal(current(expired.id).last_error,'handoff_unconfirmed');
 assert.equal(current(expired.id).attempts,6);
 assert.equal((await s.run()).data.processed,false);
});
