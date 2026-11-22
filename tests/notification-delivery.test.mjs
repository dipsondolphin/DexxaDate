import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {initAuth} from '../services/auth-store.mjs';
import {notificationDefaults,validateNotificationChoices,inQuietHours,notificationNotice,initNotifications,expireNotificationJobs} from '../services/notification-store.mjs';
import {notificationMailConfig,sealNotification,openNotification} from '../services/notification-mail-store.mjs';
process.env.TOKEN_SECRET||='Fictional-notification-test-signing-key-'.repeat(3);
const {notificationBroker,sendNotificationMail}=await import('../services/notification-broker.mjs');
test('notification choices require explicit consent, safe time zones and valid quiet windows',()=>{assert.throws(()=>validateNotificationChoices({...notificationDefaults,emailEnabled:true}));assert.throws(()=>validateNotificationChoices({...notificationDefaults,timeZone:'not/a/zone'}));assert.throws(()=>validateNotificationChoices({...notificationDefaults,quietEnabled:true,quietEnd:1320}));assert.equal(validateNotificationChoices({...notificationDefaults,emailEnabled:true,consent:true,noticeVersion:notificationNotice}).emailEnabled,true);const p={...notificationDefaults,quietEnabled:true};assert.equal(inQuietHours(p,Date.parse('2026-11-06T23:00:00Z')),true);assert.equal(inQuietHours(p,Date.parse('2026-11-06T07:00:00Z')),false);assert.equal(inQuietHours({...p,timeZone:'America/New_York'},Date.parse('2026-11-01T06:30:00Z')),true);assert.equal(inQuietHours({...p,quietStart:540,quietEnd:1020},Date.parse('2026-11-06T12:00:00Z')),true);});
test('optional email config fails closed; encrypted previews bind recipient account and job',()=>{const key=randomBytes(32).toString('hex');assert.equal(notificationMailConfig({}).ready,false);assert.equal(notificationMailConfig({NOTIFICATION_EMAIL_MODE:'local',NOTIFICATION_ENCRYPTION_KEY:key,NOTIFICATION_PUBLIC_URL:'http://127.0.0.1:4173'}).ready,true);const env={NOTIFICATION_EMAIL_MODE:'resend',NOTIFICATION_ENCRYPTION_KEY:key,NOTIFICATION_PUBLIC_URL:'https://solace.example',NOTIFICATION_EMAIL_FROM:'Solace <updates@solace.example>',RESEND_NOTIFICATION_KEY:'fictional-only',NOTIFICATION_LIVE_ENABLED:'true'};assert.equal(notificationMailConfig(env).ready,true);assert.equal(notificationMailConfig({...env,NOTIFICATION_LIVE_ENABLED:'false'}).ready,false);assert.equal(notificationMailConfig({...env,NOTIFICATION_EMAIL_FROM:'a@b.test\r\nBcc:x@y.test'}).ready,false);const payload=sealNotification('job','member',{text:'generic'},key),r={id:'job',account:'member',payload};assert.equal(openNotification(r,key).text,'generic');assert.throws(()=>openNotification({...r,account:'other'},key));assert.throws(()=>openNotification({...r,id:'other'},key));});
test('broker persists retry deadlines and the original send across a restart',async t=>{
 const db=new DatabaseSync(':memory:');
 initAuth(db);
 db.prepare("INSERT INTO accounts(id,email,password,salt,gender,age,email_verified) VALUES('notice-member','member@fixture.test','00','00','woman',30,1)").run();
 const config={ready:true,mode:'local',key:randomBytes(32).toString('hex'),origin:'http://127.0.0.1:4173',from:'Solace <updates@fixture.test>'};
 let now=Date.now(),checks=0,permission='allow';
 const expiresAt=now+3600000,clock=()=>now;
 const permit=async jobId=>{
  checks++;
  if(permission==='quiet'&&checks%2===0)return{allow:false,reason:'quiet_hours'};
  if(permission==='outage'&&checks%2===0)throw Error('Source temporarily unavailable');
  if(permission==='deny')return{allow:false};
  return{allow:true,jobId,account:'notice-member',category:'support',expiresAt};
 };
 const local=notificationBroker(db,{config,permit,clock,send:()=>assert.fail('Provider called in local mode')});
 const id='ab'.repeat(16),lease='a'.repeat(43);
 t.after(()=>{local.dispose();db.close();});
 assert.deepEqual(await local.deliver({jobId:id,lease}),{status:'preview',attempts:1});
 const raw=Buffer.from(db.prepare('SELECT payload FROM notification_mail_payloads').get().payload);
 assert.ok(!raw.includes(Buffer.from('member@fixture.test')));

 const liveId='cd'.repeat(16),payloads=[],request={jobId:liveId,lease};
 const liveConfig={...config,mode:'resend'};
 const live=notificationBroker(db,{config:liveConfig,permit,clock,send:async(p,c,id)=>{
  payloads.push({id,payload:JSON.stringify(p)});
  throw Object.assign(new Error('provider_unavailable'),{retryable:true,retryDelayMs:120000});
 }});
 t.after(()=>live.dispose());
 permission='quiet';
 assert.deepEqual(await live.deliver(request),{status:'deferred',attempts:0,reason:'quiet_hours'});
 permission='outage';
 assert.deepEqual(await live.deliver(request),{status:'deferred',attempts:0,reason:'authority_unavailable'});
 assert.equal(payloads.length,0);
 permission='allow';
 assert.deepEqual(await live.deliver(request),{status:'retry',attempts:1,reason:'provider_unavailable',retryAt:now+120000,uncertain:true});
 live.dispose();

 const restarted=notificationBroker(db,{config:{...liveConfig,origin:'https://other.example.test'},permit,clock,send:async(p,c,id)=>{
  payloads.push({id,payload:JSON.stringify(p)});
  return 'fictional-provider-id';
 }});
 t.after(()=>restarted.dispose());
 assert.deepEqual(await restarted.deliver({...request,receiptOnly:true}),{status:'unconfirmed',attempts:1,reason:'provider_unavailable',retryAt:now+120000});
 assert.deepEqual(await restarted.deliver(request),{status:'deferred',attempts:1,reason:'provider_backoff',retryAt:now+120000,uncertain:true});
 assert.equal(payloads.length,1);
 now+=120000;
 assert.deepEqual(await restarted.deliver(request),{status:'accepted',attempts:2});
 assert.deepEqual(payloads[0],payloads[1]);
 assert.ok(JSON.parse(payloads[0].payload).text.includes('No message text'));
 assert.equal(db.prepare('SELECT count(*) AS total FROM notification_mail_payloads WHERE id=?').get(liveId).total,0);
 permission='deny';
 assert.deepEqual(await restarted.deliver({...request,receiptOnly:true}),{status:'accepted',attempts:2});
 assert.equal((await restarted.deliver({jobId:'ef'.repeat(16),lease})).status,'cancelled');
 assert.equal(payloads.length,2);
});
test('provider adapter uses fixed endpoint and stable idempotency, and classifies retryable errors',async t=>{const original=globalThis.fetch;let seen;globalThis.fetch=async(url,options)=>{seen={url,options};return new Response(JSON.stringify({id:'fake-id'}),{status:200});};t.after(()=>{globalThis.fetch=original;});const p={from:'updates@fixture.test',to:'member@fixture.test',subject:'Generic',text:'Open your inbox'};assert.equal(await sendNotificationMail(p,{apiKey:'fictional'},'job'),'fake-id');assert.equal(seen.url,'https://api.resend.com/emails');assert.equal(seen.options.headers['Idempotency-Key'],'solace-notification/job');globalThis.fetch=async()=>new Response(JSON.stringify({name:'concurrent_idempotent_requests'}),{status:409});await assert.rejects(sendNotificationMail(p,{apiKey:'fictional'},'job'),e=>e.retryable===true);globalThis.fetch=async()=>new Response('{}',{status:400});await assert.rejects(sendNotificationMail(p,{apiKey:'fictional'},'job'),e=>e.retryable===false);
 globalThis.fetch=async()=>new Response('{}',{status:429,headers:{'Retry-After':'120'}});
 await assert.rejects(sendNotificationMail(p,{apiKey:'fictional'},'job'),e=>e.retryable===true&&e.uncertain===false&&e.retryDelayMs===120000);
 globalThis.fetch=async()=>new Response('{}',{status:429,headers:{'Retry-After':'invalid'}});
 await assert.rejects(sendNotificationMail(p,{apiKey:'fictional'},'job'),e=>e.retryDelayMs===0);
});

test('outbox bounds new jobs, suppresses staff/duplicate events and expires payload-free history',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE notifications(id INTEGER PRIMARY KEY,account TEXT,kind TEXT,reference TEXT,read_at TEXT)');initNotifications(db);const now=Date.now();
 db.prepare('INSERT INTO notification_preferences VALUES(?,1,1,1,1,1,1,1,0,1320,420,?,1,?,?)').run('member','UTC',notificationNotice,now);
 const notice=db.prepare('INSERT INTO notifications(account,kind,reference) VALUES(?,?,?)');notice.run('member','message','thread');notice.run('member','message','thread');assert.equal(db.prepare('SELECT count(*) n FROM notification_outbox').get().n,1);
 notice.run('member','staff','private-staff-reference');assert.equal(db.prepare('SELECT count(*) n FROM notification_outbox').get().n,1);
 for(let i=0;i<15;i++)notice.run('member','support','ticket-'+i);assert.equal(db.prepare('SELECT count(*) n FROM notification_outbox').get().n,10);
 assert.equal(db.prepare('SELECT count(*) AS invalid FROM notification_outbox WHERE expires_at-created_at<>?').get(20*3600000).invalid,0);
 db.prepare("UPDATE notification_outbox SET expires_at=1 WHERE category='messages'").run();expireNotificationJobs(db);assert.equal(db.prepare("SELECT status FROM notification_outbox WHERE category='messages'").get().status,'cancelled');
 db.prepare("UPDATE notification_outbox SET created_at=? WHERE category='messages'").run(now-31*86400000);expireNotificationJobs(db);assert.equal(db.prepare('SELECT count(*) n FROM notification_outbox').get().n,9);const leased=db.prepare('SELECT id FROM notification_outbox LIMIT 1').get().id;db.prepare("UPDATE notification_outbox SET status='leased',attempts=1,expires_at=1,lease_until=? WHERE id=?").run(Date.now()+60000,leased);expireNotificationJobs(db);assert.equal(db.prepare('SELECT status FROM notification_outbox WHERE id=?').get(leased).status,'leased');db.prepare('UPDATE notification_outbox SET lease_until=1,expires_at=? WHERE id=?').run(now-1000,leased);
 expireNotificationJobs(db,now);
 assert.equal(db.prepare('SELECT status FROM notification_outbox WHERE id=?').get(leased).status,'leased');
 expireNotificationJobs(db,now+3600000);
 assert.equal(db.prepare('SELECT last_error FROM notification_outbox WHERE id=?').get(leased).last_error,'handoff_unconfirmed');db.close();
});
