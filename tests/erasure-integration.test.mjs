import {test} from 'node:test';
import {platformPrivacyFixture} from './platform-privacy-fixture.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {hotp} from '../services/mfa-crypto.mjs';
import {dateSafetyNotice} from '../services/date-safety-store.mjs';
import {accountFingerprint} from '../services/erasure-fence.mjs';
import fields from '../shared/profile-fields.json' with {type:'json'};

test('complete account erasure: reviewed holds, durable worker, failures, replay, peer retention and resurrection fences',{timeout:60000},async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'solace-erasure-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],stores=[];
 const ports={gateway:19800,auth:19801,relationships:19802,profiles:19803,referrals:19804,membership:19805,global:19806,hospitality:19807};
 t.after(async()=>{for(const store of stores)store.close();const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-erasure-'));await rm(root,{recursive:true,force:true});});
 const platform=await platformPrivacyFixture(secret,'http://127.0.0.1:19801');t.after(platform.close);
 async function start(name){const env={...process.env,PLATFORM_PRIVACY_ENABLED:'true',PLATFORM_API_URL:platform.origin,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,CHAT_PHOTO_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:19800',HOST:'127.0.0.1',PORT:String(ports[name]),DB_PATH:path.join(root,name+'.sqlite')};for(const [service,variable]of Object.entries({auth:'AUTH_URL',profiles:'PROFILE_URL',relationships:'RELATIONSHIP_URL',referrals:'REFERRAL_URL',membership:'MEMBERSHIP_URL',global:'GLOBAL_URL',hospitality:'HOSPITALITY_URL'}))env[variable]='http://127.0.0.1:'+ports[service];
  const c=spawn(process.execPath,[`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env});children.push(c);let error='';c.stderr.on('data',v=>error+=v);for(let i=0;i<120;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/health`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Startup failed');}
 let auth=await start('auth');for(const name of ['relationships','referrals','membership','global','hospitality'])await start(name);let profiles=await start('profiles');await start('gateway');
 const open=name=>{const db=new DatabaseSync(path.join(root,name+'.sqlite'));stores.push(db);return db;},authDb=open('auth'),relDb=open('relationships'),profileDb=open('profiles'),hospitalityDb=open('hospitality'),refDb=open('referrals'),membershipDb=open('membership');
 async function call(route,token,body,method=body?'POST':'GET'){const r=await fetch('http://127.0.0.1:19800/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:r.status,data:await r.json()};}
 const worker=fixtureToken(root,secret,{sub:'erasure-worker',scope:'privacy-worker'});
 async function tick(){const r=await fetch('http://127.0.0.1:19801/internal/privacy/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+worker},body:'{}'});assert.equal(r.status,200);return r.json();}
 const password='Fictional-erasure-test-password!',memberEmail='erase-fixture@example.test';
 async function register(email,gender='woman',referralCode){const r=await call('auth/register',null,{email,password,age:30,gender,referralCode});assert.equal(r.status,200);return{token:r.data.token,id:JSON.parse(Buffer.from(r.data.token.split('.')[0],'base64url')).sub};}
 const peer=await register('erasure-peer@example.test','man'),peerCode=(await call('referrals/me',peer.token)).data.code,member=await register(memberEmail,'woman',peerCode);
 for(const [who,gender]of[[member,'woman'],[peer,'man']])fixtureToken(root,secret,{sub:who.id,gender,verified:true});
 relDb.prepare('INSERT INTO live_preferences VALUES(?,1,1,1,1)').run(member.id);
 const dateConsent={noticeVersion:dateSafetyNotice,consent:true};
 const dateIds=[];
 for(const [owner,recipient] of [[member,peer],[peer,member]]){
  const offer=await call('relationships/date-safety/codes',recipient.token,dateConsent);
  assert.equal(offer.status,200);
  const pair=await call('relationships/date-safety/contacts/link',owner.token,{...dateConsent,code:offer.data.code,label:'Private fixture contact'});
  assert.equal(pair.status,200);
  const id=randomUUID(),startsAt=Date.now()+600000;
  assert.equal((await call('relationships/date-safety/plans',owner.token,{...dateConsent,id,contactId:pair.data.id,title:'Private erasure date plan',startsAt,dueAt:startsAt+3600000})).status,200);
  dateIds.push(id);
 }

 const optionalPrefs=(await call('relationships/notification-preferences',member.token)).data;
 assert.equal((await call('relationships/notification-preferences',member.token,{...optionalPrefs,emailEnabled:true,emailSupport:true,consent:true},'PUT')).status,200);
 await call('relationships/support/tickets',member.token,{category:'technical',subject:'Notification erasure fixture',body:'PRIVATE OPTIONAL DELIVERY FIXTURE'});
 const optionalJob=relDb.prepare('SELECT * FROM notification_outbox WHERE account=?').get(member.id);assert.ok(optionalJob);
 authDb.prepare("INSERT INTO notification_mail_receipts(id,account,category,mode,status,email_hash,created_at,expires_at) VALUES(?,?,'support','local','preview','private-recipient-hash',?,?)").run(optionalJob.id,member.id,Date.now(),Date.now()+10000);
 authDb.prepare('INSERT INTO notification_mail_payloads VALUES(?,?,?,?)').run(optionalJob.id,member.id,Buffer.from('private encrypted notification fixture'),Date.now()+10000);

 const details=Object.fromEntries(fields.filter(f=>f.core).slice(0,14).map(f=>[f.key,f.options?.[0]||'A fictional answer']));details.city='Erasure City';
 await call('profiles/me',member.token,{name:'Private erasure fixture',bio:'OWN PRIVATE BIO FOR ERASURE',details:{...details,allergies:'OWN SENSITIVE ALLERGY'},sharedFields:['city']},'PUT');await call('profiles/me',peer.token,{name:'Retained peer',bio:'OTHER MEMBER PROFILE MUST REMAIN',details:{city:'Erasure City'},sharedFields:['city']},'PUT');
 assert.equal((await call('referrals/me',peer.token)).data.balance,100);
 const earned=refDb.prepare('SELECT id FROM credit_ledger WHERE account=? AND invited=?').get(peer.id,member.id);
 refDb.prepare("INSERT INTO referral_reviews VALUES(?,?,'reversed',2,'duplicate_account',?)").run(member.id,peer.id,new Date().toISOString());
 refDb.prepare("INSERT INTO referral_review_audit(invited,inviter,actor,role,action,reason,version,created_at) VALUES(?,?,'fixture-staff','admin','reverse','duplicate_account',2,?)").run(member.id,peer.id,new Date().toISOString());
 refDb.prepare("INSERT INTO credit_ledger VALUES('fixture-reversal',?,?,-100,'referral-reversed',?,?)").run(peer.id,member.id,new Date().toISOString(),earned.id);
 const memberCode=(await call('referrals/me',member.token)).data.code;
 await call('profiles/discovery',peer.token);const choices=(await call('auth/privacy',member.token)).data;await call('auth/privacy/consents',member.token,{version:choices.version,noticeVersion:choices.noticeVersion,choices:{optional_email_updates:true,optional_product_analytics:false}},'PUT');await call('auth/mfa/setup',member.token,{password});await call('auth/email/request',member.token,{});
 await call('membership/checkout-intents',member.token,{plan:'plus',currency:'USD',cycle:'monthly',country:'US',provider:'stripe'});
 const connection=(await call('relationships/connections',member.token,{recipient:peer.id})).data.id;await call(`relationships/connections/${connection}/accept`,peer.token,{});
 await call(`relationships/connections/${connection}/messages`,member.token,{text:'OWN MESSAGE TO ERASE',clientId:'erasure-first-hello'});await call(`relationships/connections/${connection}/messages`,peer.token,{text:'PEER AUTHORED MESSAGE TO KEEP',clientId:'erasure-peer-reply'});
 const erasedPhoto='11223344-5566-7788-9900-aabbccddeeff';relDb.prepare("INSERT INTO chat_photos(id,owner,connection_id,client_id,source_hash,input_mime,hash,bytes,width,height,original_bytes,original_delete_at,consent_version,consent_at,created_at,expires_at) VALUES(?,?,?,?,?,'image/jpeg','fixture',10,640,480,20,?,'fixture','now','now',?)").run(erasedPhoto,member.id,connection,'erased-photo-client','private-photo-source',Date.now()+10000,Date.now()+10000);for(const variant of ['optimized','original'])relDb.prepare('INSERT INTO chat_photo_chunks VALUES(?,?,?,0,?)').run(erasedPhoto,member.id,variant,Buffer.from('private photo fixture'));relDb.prepare('INSERT INTO chat_photo_preferences VALUES(?,?,1,1)').run(member.id,connection);relDb.prepare('INSERT INTO chat_photo_review_access VALUES(?,?,?,0,?)').run(erasedPhoto,member.id,peer.id,Date.now());
 const erasedVoice='aabbccdd-1122-3344-5566-778899aabbcc';relDb.prepare("INSERT INTO voice_notes(id,owner,connection_id,client_id,source_hash,input_mime,hash,bytes,duration,consent_version,consent_at,created_at,expires_at) VALUES(?,?,?,?,?,'audio/mp4','fixture-hash',10,1,'fixture-notice','now','now',?)").run(erasedVoice,member.id,connection,'erased-voice-client','private-voice-source',Date.now()+10000);relDb.prepare('INSERT INTO voice_payloads VALUES(?,?,0,?)').run(erasedVoice,member.id,Buffer.from('private fixture voice'));relDb.prepare('INSERT INTO voice_preferences VALUES(?,?,1,1)').run(member.id,connection);relDb.prepare('INSERT INTO voice_review_access VALUES(?,?,?,0,?)').run(erasedVoice,member.id,peer.id,Date.now());
 const erasedCall='99887766-5544-3322-1100-aabbccddeeff',callNow=Date.now();relDb.prepare("INSERT INTO call_sessions(id,connection_id,caller,callee,kind,status,client_id,request_hash,caller_session,caller_expires,caller_direct,consent_version,caller_consent_at,created_at,ring_end,hard_end,caller_seen) VALUES(?,?,?,?,?,'ended',?,?,?,?,?,?,?,?,?,?,?)").run(erasedCall,connection,member.id,peer.id,'voice','erase-call-client','private-call-hash','private-call-session',callNow+10000,0,'fixture-call-consent',callNow,callNow,callNow,callNow,callNow);
 const report=(await call(`relationships/connections/${connection}/report`,peer.token,{reason:'other',details:'PEER SAFETY REPORT TO KEEP'})).data;
 const rememberedId=randomUUID();
 const trustedNow=new Date().toISOString(),trustedExpiry=Math.floor(Date.now()/1000)+3600;
 const deviceVersion=authDb.prepare('SELECT auth_version FROM accounts WHERE id=?').get(member.id).auth_version;
 authDb.prepare('INSERT INTO trusted_devices VALUES(?,?,?,?,?,?,?,?)')
  .run(rememberedId,member.id,randomBytes(32).toString('hex'),'Fictional remembered browser',deviceVersion,trustedNow,trustedNow,trustedExpiry);
 const location=(await call('auth/privacy/location',member.token)).data;
 assert.equal((await call('auth/privacy/location',member.token,{
  version:location.version,noticeVersion:location.noticeVersion,consent:true,latCell:385,lonCell:733,
 },'PUT')).status,200);
 const fraudReference=randomUUID();
 authDb.prepare("INSERT INTO fraud_reviews VALUES(?,?,'closed',1,?)").run(fraudReference,member.id,new Date().toISOString());
 relDb.prepare("INSERT INTO fraud_reviews VALUES(?,?,'escalated',1,?)").run(report.id,member.id,new Date().toISOString());
 relDb.prepare("INSERT INTO operations_audit(actor,role,event,reference,note,created_at) VALUES(?,'global_admin','fraud.review.escalated',?,'PRIVATE FRAUD NOTE',?)")
  .run(peer.id,report.id,new Date().toISOString());
 const supportTicket=(await call('relationships/support/tickets',member.token,{category:'account',subject:'Private erasure fixture ticket',body:'OWN SUPPORT BODY TO ERASE'})).data.id;
 assert.equal((await call(`relationships/support/tickets/${supportTicket}/messages`,member.token,{
  version:0,requestId:randomUUID(),body:'OWN SUPPORT FOLLOW-UP TO ERASE',
 })).status,200);
 await call('hospitality/partners/application',member.token,{businessName:'OWN PRIVATE BUSINESS',email:'erase-business@example.test',country:'NG'});
 const venue=(await call('hospitality/partners/venues',member.token,{name:'OWN PRIVATE VENUE',city:'Erasure City',country:'NG',category:'cafe',description:'OWN PRIVATE VENUE DESCRIPTION',priceUsd:1000,amenities:['Quiet seating']})).data;
 hospitalityDb.prepare("UPDATE venues SET status='published',demo=1 WHERE id=?").run(venue.id);
 const startAt=new Date(Date.now()+86400000).toISOString(),endAt=new Date(Date.now()+90000000).toISOString();
 const slot=await call(`hospitality/partners/venues/${venue.id}/slots`,member.token,{startsAt:startAt,endsAt:endAt,capacity:8});assert.equal(slot.status,200);const slotId=slot.data.id;
 const booking=(await call('hospitality/bookings',peer.token,{slotId,guests:2,idempotencyKey:'erasure-peer-booking'})).data;assert.ok(booking.id);
 const mediaId='00112233-4455-6677-8899-aabbccddeeff';
 profileDb.prepare('INSERT INTO profile_media(id,account,position,width,height,bytes,hash,created_at) VALUES(?,?,0,300,400,10,?,?)').run(mediaId,member.id,'erasure-photo-fixture',new Date().toISOString());
 profileDb.prepare('INSERT INTO profile_media_chunks VALUES(?,?,0,?)').run(mediaId,member.id,Buffer.from('encrypted erasure photo fixture'));
 profileDb.prepare('INSERT INTO profile_media_settings VALUES(?,1)').run(member.id);
 profileDb.prepare('INSERT INTO media_upload_requests VALUES(?,?,?,?,?)').run(member.id,mediaId,'source-hash',mediaId,new Date().toISOString());
 profileDb.prepare('INSERT INTO media_review_audit(asset_id,owner,reviewer,role,decision,reason,note,created_at) VALUES(?,?,?,?,?,?,?,?)').run(mediaId,member.id,peer.id,'admin','approve','','OWN PHOTO NOTE TO ERASE',new Date().toISOString());
 profileDb.prepare('INSERT INTO media_review_audit(asset_id,owner,reviewer,role,decision,reason,note,created_at) VALUES(?,?,?,?,?,?,?,?)').run('peer-photo',peer.id,member.id,'admin','approve','','FORMER REVIEWER NOTE TO REDACT',new Date().toISOString());
 profileDb.prepare('INSERT INTO media_originals VALUES(?,?,?,?,?,?,?,?,?)').run(mediaId,member.id,'photo',10,'original-hash','solace-original-v1',new Date().toISOString(),null,Date.now()+90*86400000);
 profileDb.prepare('INSERT INTO media_original_chunks VALUES(?,?,0,?)').run(mediaId,member.id,Buffer.from('encrypted original fixture'));
 profileDb.prepare("INSERT INTO profile_video_jobs(id,account,client_id,source_hash,input_mime,input_bytes,status,created_at,expires_at) VALUES(?,?,?,'source-hash','video/mp4',10,'queued',?,?)").run('11223344-5566-7788-9900-aabbccddeeff',member.id,'video-client-fixture',new Date().toISOString(),Date.now()+86400000);
 profileDb.prepare('INSERT INTO profile_video_sources VALUES(?,?,0,?)').run('11223344-5566-7788-9900-aabbccddeeff',member.id,Buffer.from('encrypted queued video fixture'));
 // Global Admin authentication uses a real encrypted factor; fixture sessions avoid clock sleeps.
 const admin=await register('erasure-reviewer@example.test');const setup=(await call('auth/mfa/setup',admin.token,{password})).data;assert.ok(setup.secret);
 admin.token=fixtureToken(root,secret,{sub:admin.id,mfa:true});relDb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(admin.id,'global_admin',new Date().toISOString());
 const lower=await register('erasure-lower-role@example.test');lower.token=fixtureToken(root,secret,{sub:lower.id,mfa:true});relDb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(lower.id,'admin',new Date().toISOString());
 for(const store of [authDb,relDb,profileDb,hospitalityDb,refDb,membershipDb]){store.prepare('INSERT INTO privacy_export_snapshots VALUES(?,?,?,?)').run('export-erasure-fixture',member.id,Date.now()+86400000,'{}');store.prepare('INSERT INTO privacy_export_pages VALUES(?,?,?,?,?,?,?)').run('export-erasure-fixture',member.id,0,Buffer.from('encrypted-fixture'),'hash',1,1);}
 const decisionFixture='erasure-decision-fixture';
 authDb.prepare('INSERT INTO moderation_cases(id,account,report_id,action,reason_code,member_reason,staff_note,created_by,created_role,created_at,client_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(decisionFixture,member.id,report.id,'warning','other','OWN DECISION REASON','OWN INTERNAL CASE NOTE',peer.id,'admin',new Date().toISOString(),'erase-request-fixture','hash');
 authDb.prepare("INSERT INTO moderation_appeals(id,case_id,account,body,status,created_at,response) VALUES(?,?,?,?,?,?,?)").run('erase-appeal-fixture',decisionFixture,member.id,'OWN APPEAL TO ERASE','denied',new Date().toISOString(),'OWN APPEAL RESPONSE');
 authDb.prepare('INSERT INTO moderation_notices(account,case_id,title,body,created_at) VALUES(?,?,?,?,?)').run(member.id,decisionFixture,'OWN NOTICE','OWN NOTICE BODY',new Date().toISOString());
 authDb.prepare('INSERT INTO moderation_access VALUES(?,?,?,?)').run('erase-portal-fixture',member.id,0,Date.now()+600000);
 authDb.prepare('INSERT INTO moderation_audit(account,case_id,actor,event,note,created_at) VALUES(?,?,?,?,?,?)').run(member.id,decisionFixture,peer.id,'decision.warning','OWN AUDIT NOTE',new Date().toISOString());
 const requested=await call('auth/privacy/deletion',member.token,{password,confirmation:'REQUEST ACCOUNT DELETION'});assert.equal(requested.status,200);let id=requested.data.id,route='auth/privacy/staff/requests/'+id;
 assert.equal((await tick()).processed,false);assert.equal((await call('auth/privacy/staff/requests',peer.token)).status,403);assert.equal((await call('auth/privacy/staff/requests',lower.token)).status,403);
 let view=(await call(route,admin.token)).data;assert.equal(view.status,'pending_review');assert.equal(view.job,null);
 assert.equal((await call('auth/internal/privacy/run',worker,{})).status,403);
 // A coordinator signature alone cannot bypass approval or the active job lease.
 const invalid=fixtureToken(root,secret,{sub:'privacy-coordinator',scope:'privacy-erasure',account:member.id,job:id,lease:'unapproved'});
 const denied=await fetch('http://127.0.0.1:19803/internal/privacy-erasure/erase',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+invalid},body:'{}'});assert.equal(denied.status,403);assert.ok(profileDb.prepare('SELECT 1 FROM profiles WHERE id=?').get(member.id));
 async function review(action,extra={}){view=(await call(route,admin.token)).data;authDb.prepare('UPDATE mfa_factors SET last_step=-1 WHERE account=?').run(admin.id);const body={action,version:view.version,password,code:hotp(setup.secret,Math.floor(Date.now()/30000)),note:'Reviewed fictional case references for this erasure.',...(action==='approve'?{confirmation:'APPROVE PERMANENT ERASURE'}:{}),...extra};return call(route,admin.token,body);}
 assert.equal((await review('approve',{confirmation:'wrong'})).status,400);assert.equal((await review('approve',{password:'Wrong-current-password!'})).status,403);assert.equal((await review('approve',{code:'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-0000-1111'})).status,403);
 const held=await review('hold');assert.equal(held.status,200);assert.equal(held.data.status,'held');assert.equal((await review('approve')).status,409);assert.equal((await tick()).processed,false);
 assert.equal((await review('release',{version:0})).status,409);
 const holdAgain=await review('hold');assert.equal(holdAgain.status,200);
 assert.equal((await call(route,admin.token,{action:'release',version:holdAgain.data.version,password,code:hotp(setup.secret,Math.floor(Date.now()/30000)),note:'An intentionally replayed authenticator code.'})).status,403);
 assert.equal((await call('auth/privacy/deletion/cancel',null,{email:memberEmail,password})).status,200);member.token=(await call('auth/login',null,{email:memberEmail,password})).data.token;
 const underHold=(await call('auth/privacy/deletion',member.token,{password,confirmation:'REQUEST ACCOUNT DELETION'})).data;assert.equal(underHold.status,'held');id=underHold.id;route='auth/privacy/staff/requests/'+id;assert.equal((await tick()).processed,false);
 assert.equal((await review('release')).status,200);assert.equal((await review('approve')).status,200);
 const blocked=await tick();assert.equal(blocked.status,'blocked');assert.equal((await call(route,admin.token)).data.job.last_error,'unresolved_safety_cases');assert.ok(profileDb.prepare('SELECT 1 FROM profiles WHERE id=?').get(member.id));
 await call(`relationships/staff/reports/${report.id}`,admin.token,{version:0,status:'resolved',note:'Fictional case reviewed before erasure.'},'PATCH');
 assert.equal((await review('retry')).status,200);assert.equal((await tick()).status,'blocked');assert.equal((await call(route,admin.token)).data.job.last_error,'other_member_reservations');
 await call(`hospitality/bookings/${booking.id}/cancel`,peer.token,{});
 // Cancellation before the first destructive step must leave records and holds recoverable.
 assert.equal((await call('auth/privacy/deletion/cancel',null,{email:memberEmail,password})).status,200);assert.equal((await tick()).processed,false);
 member.token=(await call('auth/login',null,{email:memberEmail,password})).data.token;assert.ok(member.token);assert.equal((await call(route,admin.token)).data.status,'cancelled');
 const second=(await call('auth/privacy/deletion',member.token,{password,confirmation:'REQUEST ACCOUNT DELETION'})).data;assert.notEqual(second.id,id);const secondRoute='auth/privacy/staff/requests/'+second.id;
 // Review the second request with fresh authentication and current version.
 async function approveSecond(){const r=(await call(secondRoute,admin.token)).data;authDb.prepare('UPDATE mfa_factors SET last_step=-1 WHERE account=?').run(admin.id);return call(secondRoute,admin.token,{action:'approve',version:r.version,password,code:hotp(setup.secret,Math.floor(Date.now()/30000)),note:'Fictional safety and booking checks have been resolved.',confirmation:'APPROVE PERMANENT ERASURE'});}
 assert.equal((await approveSecond()).status,200);const concurrent=await Promise.all([tick(),tick()]);assert.equal(concurrent.filter(v=>v.processed).length,1);assert.equal(concurrent.find(v=>v.processed).step,'checks');
 const cli=await new Promise((resolve,reject)=>{let output='',error='';const c=spawn(process.execPath,['scripts/erasure-worker.mjs'],{windowsHide:true,env:{...process.env,TOKEN_SECRET:secret,AUTH_URL:'http://127.0.0.1:19801'},stdio:['ignore','pipe','pipe']});children.push(c);c.stdout.on('data',v=>output+=v);c.stderr.on('data',v=>error+=v);c.on('error',reject);c.on('exit',code=>code===0?resolve(JSON.parse(output)):reject(Error(error)));});assert.equal(cli.step,'hospitality');assert.equal((await tick()).step,'relationships');assert.equal((await call('auth/privacy/deletion/cancel',null,{email:memberEmail,password})).status,409);
 let job=authDb.prepare('SELECT * FROM privacy_erasure_jobs WHERE request_id=?').get(second.id);assert.equal(job.cursor,3);
 const profileExit=new Promise(r=>profiles.once('exit',r));profiles.kill();await profileExit;
 for(let attempt=1;attempt<=5;attempt++){authDb.prepare('UPDATE privacy_erasure_jobs SET next_attempt=0 WHERE request_id=?').run(second.id);assert.equal((await tick()).status,attempt===5?'failed':'retry');}
 assert.equal((await tick()).processed,false);assert.ok(authDb.prepare('SELECT 1 FROM accounts WHERE id=?').get(member.id));profiles=await start('profiles');
 const failed=(await call(secondRoute,admin.token)).data;authDb.prepare('UPDATE mfa_factors SET last_step=-1 WHERE account=?').run(admin.id);assert.equal((await call(secondRoute,admin.token,{action:'retry',version:failed.version,password,code:hotp(setup.secret,Math.floor(Date.now()/30000)),note:'The fictional participant has recovered.'})).status,200);
 // Simulate a domain commit whose response was lost, then recover an expired lease after restart.
 job=authDb.prepare('SELECT * FROM privacy_erasure_jobs WHERE request_id=?').get(second.id);authDb.prepare("UPDATE privacy_erasure_jobs SET status='running',lease='lost-response',lease_until=? WHERE id=?").run(Date.now()+120000,job.id);
 const valid=fixtureToken(root,secret,{sub:'privacy-coordinator',scope:'privacy-erasure',account:member.id,job:job.id,lease:'lost-response'});
 const lost=await fetch('http://127.0.0.1:19803/internal/privacy-erasure/erase',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+valid},body:'{}'});assert.equal(lost.status,200);assert.equal((await lost.json()).erased,true);
 const replayed=await fetch('http://127.0.0.1:19803/internal/privacy-erasure/erase',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+valid},body:'{}'});assert.equal((await replayed.json()).replayed,true);
 assert.throws(()=>profileDb.prepare('INSERT INTO profiles(id,name,bio,gender) VALUES(?,?,?,?)').run(member.id,'Late write','Late body','woman'),/erased_account_write_denied/);
 authDb.prepare('UPDATE privacy_erasure_jobs SET lease_until=0 WHERE id=?').run(job.id);const authExit=new Promise(r=>auth.once('exit',r));auth.kill();await authExit;auth=await start('auth');assert.equal((await tick()).step,'profiles');assert.equal((await tick()).step,'referrals');assert.equal((await tick()).step,'membership');assert.equal((await tick()).step,'platform');
 job=authDb.prepare('SELECT * FROM privacy_erasure_jobs WHERE id=?').get(job.id);const validReceipts=job.receipts,broken=JSON.parse(job.receipts);delete broken.profiles;authDb.prepare('UPDATE privacy_erasure_jobs SET receipts=? WHERE id=?').run(JSON.stringify(broken),job.id);
 assert.equal((await tick()).status,'retry');assert.ok(authDb.prepare('SELECT 1 FROM accounts WHERE id=?').get(member.id));authDb.prepare('UPDATE privacy_erasure_jobs SET receipts=?,next_attempt=0 WHERE id=?').run(validReceipts,job.id);
 assert.equal((await tick()).status,'completed');assert.equal((await tick()).processed,false);
 const complete=(await call(secondRoute,admin.token)).data;assert.equal(complete.status,'completed');assert.equal(Object.keys(complete.job.receipts).length,7);assert.ok(complete.account.startsWith('erased-'));assert.equal(complete.job.last_error,'');
 assert.equal(authDb.prepare('SELECT 1 FROM accounts WHERE id=?').get(member.id),undefined);assert.equal(authDb.prepare('SELECT count(*) AS n FROM sessions WHERE account=?').get(member.id).n,0);assert.equal(authDb.prepare('SELECT count(*) AS n FROM privacy_consents WHERE account=?').get(member.id).n,0);
 assert.equal(authDb.prepare('SELECT count(*) AS n FROM mfa_factors WHERE account=?').get(member.id).n,0);assert.equal(authDb.prepare('SELECT count(*) AS n FROM account_actions WHERE account=?').get(member.id).n,0);assert.equal(authDb.prepare('SELECT count(*) AS n FROM auth_mail').get().n,0);assert.equal(membershipDb.prepare('SELECT count(*) AS n FROM daily_usage WHERE account=?').get(peer.id).n,1);
 assert.equal(relDb.prepare('SELECT count(*) AS n FROM messages WHERE sender=?').get(member.id).n,0);assert.ok(relDb.prepare('SELECT 1 FROM messages WHERE sender=? AND body=?').get(peer.id,'PEER AUTHORED MESSAGE TO KEEP'));assert.equal(relDb.prepare('SELECT status FROM connections WHERE id=?').get(connection).status,'closed');
 assert.equal((await call('relationships/conversations',peer.token)).data.items.find(c=>c.id===connection).memberName,'Deleted member');
 assert.equal(relDb.prepare('SELECT count(*) AS n FROM support_tickets WHERE account=?').get(member.id).n,0);assert.ok(relDb.prepare('SELECT 1 FROM reports WHERE reporter=? AND details=?').get(peer.id,'PEER SAFETY REPORT TO KEEP'));
 assert.equal(relDb.prepare('SELECT count(*) AS n FROM support_ticket_messages WHERE account=?').get(member.id).n,0);
 assert.throws(()=>relDb.prepare(`INSERT INTO support_ticket_messages(ticket_id,account,side,body,created_at)
   VALUES(?,?,'member','Late support follow-up',?)`).run(supportTicket,member.id,new Date().toISOString()),/erased_account_write_denied/);
 assert.equal(refDb.prepare('SELECT count(*) AS n FROM credit_ledger WHERE account=?').get(peer.id).n,2);
 assert.equal((await call('referrals/me',peer.token)).data.balance,0);
 assert.equal(refDb.prepare('SELECT count(*) AS n FROM credit_ledger WHERE invited=?').get(member.id).n,0);
 assert.equal(refDb.prepare('SELECT count(*) AS n FROM referral_reviews WHERE invited=?').get(member.id).n,0);
 assert.equal(refDb.prepare('SELECT count(*) AS n FROM referral_review_audit WHERE invited=?').get(member.id).n,0);assert.equal(refDb.prepare('SELECT 1 FROM invite_codes WHERE code=?').get(memberCode),undefined);
 assert.equal(membershipDb.prepare('SELECT 1 FROM checkout_intents WHERE account=?').get(member.id),undefined);assert.equal(hospitalityDb.prepare('SELECT owner FROM venues WHERE id=?').get(venue.id).owner,'erased-'+job.id);assert.equal((await call('hospitality/bookings',peer.token)).data.find(b=>b.id===booking.id).venueName,'Former venue');
 assert.equal((await call('auth/login',null,{email:memberEmail,password})).status,401);assert.equal((await call('auth/privacy/deletion/cancel',null,{email:memberEmail,password})).status,403);
 for(const [service,db]of Object.entries({auth:authDb,profiles:profileDb,relationships:relDb,referrals:refDb,membership:membershipDb,hospitality:hospitalityDb})){const receipt=db.prepare('SELECT * FROM privacy_erasure_receipts WHERE account_hash=?').get(accountFingerprint(member.id));assert.equal(receipt.job_id,job.id,service);}
 for(const table of ['moderation_cases','moderation_appeals','moderation_access','moderation_notices','moderation_audit'])assert.equal(authDb.prepare(`SELECT count(*) AS n FROM ${table} WHERE account=?`).get(member.id).n,0);
 assert.throws(()=>authDb.prepare('INSERT INTO accounts(id,email,password,salt,gender,age) VALUES(?,?,?,?,?,?)').run(member.id,'resurrect@example.test','hash','salt','woman',30),/erased_account_write_denied/);
 assert.throws(()=>relDb.prepare('INSERT INTO messages(id,connection_id,sender,body,created_at) VALUES(?,?,?,?,?)').run('late-message',connection,member.id,'late',new Date().toISOString()),/erased_account_write_denied/);
 assert.throws(()=>membershipDb.prepare('INSERT INTO daily_usage VALUES(?,?,?,?,?)').run(member.id,'discovery','2099-01-01','late',new Date().toISOString()),/erased_account_write_denied/);
 assert.throws(()=>refDb.prepare('INSERT INTO invite_codes VALUES(?,?)').run(member.id,'LATE-INVITATION'),/erased_account_write_denied/);
 assert.throws(()=>hospitalityDb.prepare('INSERT INTO partner_applications(account,business_name,email,country,created_at) VALUES(?,?,?,?,?)').run(member.id,'Late business','late@example.test','NG',new Date().toISOString()),/erased_account_write_denied/);
 // A new account can use the released address, with a fresh identity and no inherited records.
 const replacement=await register(memberEmail);assert.notEqual(replacement.id,member.id);assert.equal((await call('profiles/me',replacement.token)).data,null);assert.equal((await call('auth/privacy',replacement.token)).data.deletionRequests.length,0);
 for(const store of [authDb,relDb,profileDb,hospitalityDb,refDb,membershipDb]){assert.equal(store.prepare('SELECT count(*) AS n FROM privacy_export_snapshots WHERE account=?').get(member.id).n,0);assert.equal(store.prepare('SELECT count(*) AS n FROM privacy_export_pages WHERE account=?').get(member.id).n,0);assert.throws(()=>store.prepare('INSERT INTO privacy_export_snapshots VALUES(?,?,?,?)').run('late-export',member.id,Date.now()+1000,'{}'),/erased_account_write_denied/);}

 for(const [table,column] of [['voice_notes','owner'],['voice_payloads','account'],['voice_preferences','account'],['voice_review_access','owner']])assert.equal(relDb.prepare('SELECT count(*) n FROM '+table+' WHERE '+column+'=?').get(member.id).n,0);assert.throws(()=>relDb.prepare('INSERT INTO voice_payloads VALUES(?,?,0,?)').run('late-voice',member.id,Buffer.from('late')),/erased_account_write_denied/);assert.throws(()=>relDb.prepare('INSERT INTO voice_preferences VALUES(?,?,1,1)').run(member.id,connection),/erased_account_write_denied/);
 for(const [table,column] of [['chat_photos','owner'],['chat_photo_chunks','account'],['chat_photo_preferences','account'],['chat_photo_review_access','owner']])assert.equal(relDb.prepare('SELECT count(*) n FROM '+table+' WHERE '+column+'=?').get(member.id).n,0);assert.throws(()=>relDb.prepare("INSERT INTO chat_photo_chunks VALUES(?,?,'original',0,?)").run('late-chat-photo',member.id,Buffer.from('late')),/erased_account_write_denied/);assert.throws(()=>relDb.prepare('INSERT INTO chat_photo_preferences VALUES(?,?,1,1)').run(member.id,connection),/erased_account_write_denied/);
 for(const [db,tables]of [[authDb,['notification_mail_receipts','notification_mail_payloads']],[relDb,['notification_preferences','notification_preference_events','notification_outbox']]])for(const table of tables)assert.equal(db.prepare('SELECT count(*) n FROM '+table+' WHERE account=?').get(member.id).n,0,table);
 assert.throws(()=>authDb.prepare('INSERT INTO notification_mail_payloads VALUES(?,?,?,?)').run('late-notification',member.id,Buffer.from('late'),Date.now()+1000),/erased_account_write_denied/);
 assert.throws(()=>relDb.prepare("INSERT INTO notification_outbox(id,notification_id,account,category,reference,created_at,expires_at,updated_at) VALUES('late',999999,?,'support','late',1,2,1)").run(member.id),/erased_account_write_denied/);
 assert.equal(relDb.prepare('SELECT count(*) n FROM trusted_date_contacts WHERE owner=? OR recipient=?').get(member.id,member.id).n,0);
 assert.equal(relDb.prepare('SELECT count(*) n FROM trusted_contact_codes WHERE account=?').get(member.id).n,0);
 assert.equal(relDb.prepare('SELECT id FROM date_safety_plans WHERE id=?').get(dateIds[0]),undefined);
 const preservedPlan=relDb.prepare('SELECT owner,contact_id,payload FROM date_safety_plans WHERE id=?').get(dateIds[1]);
 assert.equal(preservedPlan.owner,peer.id);assert.equal(preservedPlan.contact_id,null);assert.ok(preservedPlan.payload);
 assert.equal(relDb.prepare("SELECT count(*) n FROM notifications WHERE kind='date_safety' AND reference=?").get(dateIds[0]).n,0);
 assert.throws(()=>relDb.prepare('INSERT INTO trusted_date_contacts VALUES(?,?,?,?,?,?)').run('late-contact',peer.id,member.id,Buffer.from('late'),dateSafetyNotice,Date.now()),/erased_account_write_denied/);
 assert.throws(()=>relDb.prepare('INSERT INTO date_safety_plans(id,owner,expires_at,created_at,consent_version) VALUES(?,?,?,?,?)').run('late-plan',member.id,Date.now()+1000,Date.now(),dateSafetyNotice),/erased_account_write_denied/);
 for(const db of [authDb,relDb]){
  assert.equal(db.prepare('SELECT count(*) n FROM fraud_reviews WHERE subject=?').get(member.id).n,0);
  assert.throws(()=>db.prepare("INSERT INTO fraud_reviews VALUES(?,?,'closed',1,?)").run('late-fraud',member.id,new Date().toISOString()),/erased_account_write_denied/);
 }
 assert.equal(authDb.prepare('SELECT id FROM trusted_devices WHERE id=?').get(rememberedId),undefined);
 assert.throws(()=>authDb.prepare('INSERT INTO trusted_devices VALUES(?,?,?,?,?,?,?,?)')
  .run('late-device',member.id,randomBytes(32).toString('hex'),'Late browser',deviceVersion,trustedNow,trustedNow,trustedExpiry),/erased_account_write_denied/);
 assert.equal(authDb.prepare('SELECT version FROM location_privacy WHERE account=?').get(member.id),undefined);
 assert.throws(()=>authDb.prepare('INSERT INTO location_privacy(account,version) VALUES(?,1)').run(member.id),/erased_account_write_denied/);
 assert.equal(authDb.prepare("SELECT count(*) AS n FROM auth_audit WHERE account=? AND event LIKE 'location.%'").get(member.id).n,0);
 const clearedFraudNote=relDb.prepare("SELECT reference,note FROM operations_audit WHERE event='fraud.review.escalated'").get();
 assert.equal(clearedFraudNote.reference,'erased-record');assert.equal(clearedFraudNote.note,'');
 const minimizedCall=relDb.prepare('SELECT * FROM call_sessions WHERE id=?').get(erasedCall);assert.ok(minimizedCall.caller.startsWith('erased-'));assert.equal(minimizedCall.caller_session,'');assert.equal(minimizedCall.request_hash,'');assert.throws(()=>relDb.prepare('UPDATE call_sessions SET caller=? WHERE id=?').run(member.id,erasedCall),/erased_account_write_denied/);assert.throws(()=>relDb.prepare('INSERT INTO call_locks VALUES(?,?)').run(member.id,erasedCall),/erased_account_write_denied/);
 assert.equal(relDb.prepare('SELECT count(*) n FROM live_preferences WHERE account=?').get(member.id).n,0);assert.throws(()=>relDb.prepare('INSERT INTO live_preferences VALUES(?,1,1,1,1)').run(member.id),/erased_account_write_denied/);
 for(const table of ['profile_media','profile_media_chunks','profile_media_settings','media_upload_requests','media_originals','media_original_chunks','profile_video_jobs','profile_video_sources'])assert.equal(profileDb.prepare(`SELECT count(*) AS n FROM ${table} WHERE account=?`).get(member.id).n,0);assert.equal(profileDb.prepare('SELECT count(*) AS n FROM media_review_audit WHERE owner=? OR reviewer=?').get(member.id,member.id).n,0);assert.equal(profileDb.prepare('SELECT note FROM media_review_audit WHERE owner=?').get(peer.id).note,'');assert.throws(()=>profileDb.prepare('INSERT INTO profile_media_chunks VALUES(?,?,0,?)').run('late-photo',member.id,Buffer.from('late')),/erased_account_write_denied/);

 assert.throws(()=>profileDb.prepare('INSERT INTO media_original_chunks VALUES(?,?,0,?)').run('late-original',member.id,Buffer.from('late')),/erased_account_write_denied/);assert.throws(()=>profileDb.prepare('INSERT INTO profile_video_sources VALUES(?,?,0,?)').run('late-source',member.id,Buffer.from('late')),/erased_account_write_denied/);

});
