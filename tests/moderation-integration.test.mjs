import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {sealSecret,base32} from '../services/mfa-crypto.mjs';
import {fixtureToken} from './identity-fixture.mjs';
import {createHmac} from 'node:crypto';
import sharp from 'sharp';
import {privateExport} from '../services/privacy-export.mjs';

test('moderation enforces restrictions across services, isolates appeals and privacy access, and requires independent fresh-MFA review',{timeout:90000},async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'solace-moderation-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],stores=[];
 const ports={gateway:20300,auth:20301,relationships:20302,profiles:20303,referrals:20304,membership:20305,global:20306,hospitality:20307,web:20308};
 const env={...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,PRIVACY_EXPORT_KEY:key,AUTH_EMAIL_KEY:key,MEDIA_ENCRYPTION_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:20308',HOST:'127.0.0.1',...Object.fromEntries(Object.entries(ports).filter(([n])=>n!=='web'&&n!=='gateway').map(([n,p])=>[(n==='relationships'?'RELATIONSHIP':n==='profiles'?'PROFILE':n==='referrals'?'REFERRAL':n.toUpperCase())+'_URL','http://127.0.0.1:'+p])),GATEWAY_URL:'http://127.0.0.1:20300'};
 t.after(async()=>{stores.forEach(d=>d.close());const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(dir).startsWith(path.resolve(tmpdir())+path.sep+'solace-moderation-'));await rm(dir,{recursive:true,force:true});});
 async function start(name){const c=spawn(process.execPath,[name==='web'?'server.mjs':`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...env,PORT:String(ports[name]),WEB_PORT:String(ports.web),DB_PATH:path.join(dir,name+'.sqlite')}});children.push(c);let error='';c.stderr.on('data',v=>error+=v);for(let i=0;i<160;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/${name==='web'?'':'health'}`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Startup failed');}
 const auth=await start('auth'),rel=await start('relationships');for(const n of ['profiles','referrals','membership','global','hospitality','gateway','web'])await start(n);
 const open=n=>{const d=new DatabaseSync(path.join(dir,n+'.sqlite'));stores.push(d);return d;},adb=open('auth'),rdb=open('relationships');
 async function call(route,token,body,method=body?'POST':'GET',portal){const r=await fetch('http://127.0.0.1:20308/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(portal?{'X-Moderation-Access':portal}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:r.status,data:await r.json()};}
 const password='Fictional-moderation-2026!';
 async function member(email,gender='woman'){const r=await call('auth/register',null,{email,password,gender,age:30});assert.equal(r.status,200);return{email,token:r.data.token,id:JSON.parse(Buffer.from(r.data.token.split('.')[0],'base64url')).sub};}
 const woman=await member('moderation-woman@example.test'),man=await member('moderation-man@example.test','man'),security=await member('moderation-security@example.test'),admin=await member('moderation-admin@example.test'),other=await member('moderation-other@example.test'),support=await member('moderation-support@example.test');
 const secrets=new Map();process.env.MFA_ENCRYPTION_KEY=key;
 function hotp(encoded){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits='';for(const c of encoded)bits+=alphabet.indexOf(c).toString(2).padStart(5,'0');const bytes=Buffer.from((bits.match(/.{8}/g)||[]).map(b=>parseInt(b,2))),counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac('sha1',bytes).update(counter).digest(),off=h.at(-1)&15;return String((h.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
 function fresh(u){adb.prepare('UPDATE mfa_factors SET last_step=-1 WHERE account=?').run(u.id);return hotp(secrets.get(u.id));}
 for(const [u,role]of[[security,'security'],[admin,'admin'],[support,'support']]){u.token=fixtureToken(dir,secret,{sub:u.id,mfa:true,verified:true});const factor=base32(randomBytes(20));secrets.set(u.id,factor);adb.prepare('UPDATE mfa_factors SET secret=? WHERE account=?').run(sealSecret(u.id,factor),u.id);rdb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(u.id,role,new Date().toISOString());}
 for(const [u,name,gender]of[[woman,'Woman fixture','woman'],[man,'Man fixture','man']]){fixtureToken(dir,secret,{sub:u.id,gender,verified:true});assert.equal((await call('profiles/me',u.token,{name,bio:'Fictional moderation test profile.',details:{city:'Lagos'},sharedFields:['city']},'PUT')).status,200);}
 const c=(await call('relationships/connections',woman.token,{recipient:man.id})).data;assert.ok(c.id);assert.equal((await call(`relationships/connections/${c.id}/accept`,man.token,{})).status,200);assert.equal((await call(`relationships/connections/${c.id}/messages`,woman.token,{text:'A thoughtful beginning.'})).status,200);
 const report=(await call(`relationships/connections/${c.id}/report`,woman.token,{reason:'harassment',details:'Fictional report for reviewed enforcement.'})).data.id;
 // Shared photos must disappear on new delivery requests when the owner is restricted.
 const photoIds=[];
 for(const background of ['#d1aaab','#bba1e1','#91b2a9']){
  const photoBytes=await sharp({create:{width:160,height:160,channels:3,background}}).png().toBuffer();
  const upload=await fetch('http://127.0.0.1:20308/api/profiles/me/media',{
   method:'POST',headers:{Authorization:'Bearer '+man.token,'Content-Type':'image/png','X-Upload-Id':randomUUID()},
   body:photoBytes,
  });
  assert.equal(upload.status,200);
  const photo=(await upload.json()).items.at(-1);
  photoIds.push(photo.id);
  assert.equal((await call(`profiles/media/review/${photo.id}`,security.token,{
   version:photo.version,decision:'approve',note:'Fictional moderation photo fixture approved.',
  })).status,200);
 }
 const gallery=(await call('profiles/me/media',man.token)).data;
 assert.equal((await call('profiles/me/media/sharing',man.token,{version:gallery.version,ids:photoIds})).status,200);
 const photoFile=()=>fetch(`http://127.0.0.1:20308/api/profiles/media/${photoIds[0]}/content`,{headers:{Authorization:'Bearer '+woman.token}});assert.equal((await photoFile()).status,200);
 const body={reportId:report,clientId:randomUUID(),action:'suspend',reasonCode:'harassment',reason:'Repeated disrespectful communication violates our community standards.',note:'PRIVATE INTERNAL ENFORCEMENT EVIDENCE',days:3,password};
 const decide=(u,b=body)=>call('auth/moderation/staff/cases',u.token,{...b,code:fresh(u)});
 assert.equal((await call('auth/moderation/staff/cases',woman.token)).status,403);
 assert.equal((await call('auth/moderation/staff/cases',support.token)).status,403);
 const nonMfa=await call('auth/login',null,{email:security.email,password});assert.equal(nonMfa.data.mfaRequired,true);
 assert.equal((await call('auth/moderation/staff/cases',security.token,{...body,code:'000000'})).status,403);
 assert.equal((await decide(security,{...body,action:'ban'})).status,403);
 assert.equal((await decide(security,{...body,days:30})).status,403);
 rdb.prepare('UPDATE reports SET assigned_to=? WHERE id=?').run(admin.id,report);assert.equal((await decide(security)).status,403);rdb.prepare("UPDATE reports SET assigned_to='' WHERE id=?").run(report);
 const warned=await decide(security,{...body,clientId:randomUUID(),action:'warning'});assert.equal(warned.status,200);assert.equal((await call('auth/moderation/staff/cases',security.token,{...body,clientId:randomUUID(),action:'warning',code:hotp(secrets.get(security.id))})).status,403,'A consumed authenticator code cannot authorize another decision');assert.equal((await call('profiles/me',man.token)).status,200);
 const result=await decide(security);assert.equal(result.status,200,JSON.stringify(result.data));const id=result.data.id;
 assert.equal((await decide(security)).data.duplicate,true);assert.equal((await decide(security,{...body,reason:'A different decision using the same request.'})).status,409);
 assert.equal((await decide(security,{...body,clientId:randomUUID()})).status,409);
 for(const route of ['profiles/me','relationships/connections','referrals/me','membership/me','global/preferences','hospitality/bookings'])assert.equal((await call(route,man.token)).status,401,route);
 assert.equal((await call('auth/login',null,{email:man.email,password})).status,403);
 assert.equal((await call(`profiles/${man.id}`,woman.token)).status,404);assert.equal((await photoFile()).status,404);assert.equal((await call(`profiles/${man.id}/media`,woman.token)).status,404);
 assert.equal((await call(`relationships/connections/${c.id}/messages`,woman.token,{text:'Must not reach a restricted account.'})).status,403);
 assert.equal((await call('relationships/conversations',woman.token)).data.items[0].canSend,false);
 assert.equal((await call(`relationships/connections/${c.id}/report`,woman.token,{reason:'other',details:'Reporting remains available.'})).status,200);
 let portal=(await call('auth/moderation/access',null,{email:man.email,password})).data;assert.ok(portal.accessToken);const privacyToken=portal.privacySession.token;
 const decision=(await call('auth/moderation/decisions',null,undefined,'GET',portal.accessToken)).data;assert.equal(decision.restricted,true);assert.equal(decision.items[0].id,id);assert.ok(!JSON.stringify(decision).includes('PRIVATE INTERNAL'));assert.ok(!JSON.stringify(decision).includes(woman.id));
 assert.equal((await call('profiles/me',privacyToken)).status,401);assert.equal((await call('auth/sessions',privacyToken)).status,401);assert.equal((await call('auth/mfa',privacyToken)).data.enabled,false);assert.equal((await call('auth/privacy',privacyToken)).status,200);
 assert.equal((await call('auth/privacy/exports',privacyToken,{password})).status,200);
 const appealBody={version:0,body:'Please review the full context. I believe this decision was made in error.'};
 assert.equal((await call(`auth/moderation/cases/${id}/appeal`,null,appealBody,'POST',portal.accessToken)).status,200);
 assert.equal((await call(`auth/moderation/cases/${id}/appeal`,null,appealBody,'POST',portal.accessToken)).data.duplicate,true);
 assert.equal((await call(`auth/moderation/cases/${id}/appeal`,null,{...appealBody,body:'A second different appeal must be rejected.'},'POST',portal.accessToken)).status,409);
 const foreign=(await call('auth/moderation/access',null,{email:other.email,password})).data;
 assert.equal((await call(`auth/moderation/cases/${id}/appeal`,null,appealBody,'POST',foreign.accessToken)).status,404);
 let queue=(await call('auth/moderation/staff/cases?filter=appeals',admin.token)).data;assert.equal(queue.items.length,1);assert.equal(queue.items[0].appeal.body,appealBody.body);
 const review={version:0,caseVersion:0,outcome:'grant',response:'An independent review found insufficient grounds. Your restriction has been lifted.',note:'PRIVATE APPEAL REVIEW NOTE',password};
 assert.equal((await call(`auth/moderation/staff/cases/${id}/appeal`,security.token,{...review,code:fresh(security)})).status,403);
 // Elevation does not permit the original decision maker to review their own decision.
 rdb.prepare("UPDATE staff_members SET role='admin' WHERE account=?").run(security.id);
 assert.equal((await call(`auth/moderation/staff/cases/${id}/appeal`,security.token,{...review,code:fresh(security)})).status,403);
 assert.equal((await call(`auth/moderation/staff/cases/${id}/appeal`,admin.token,{...review,password:'Incorrect-password-2026!',code:fresh(admin)})).status,403);
 assert.equal((await call(`auth/moderation/staff/cases/${id}/appeal`,admin.token,{...review,caseVersion:9,code:fresh(admin)})).status,409);
 const granted=await call(`auth/moderation/staff/cases/${id}/appeal`,admin.token,{...review,code:fresh(admin)});assert.equal(granted.status,200,JSON.stringify(granted.data));
 assert.equal((await call(`auth/moderation/staff/cases/${id}/appeal`,admin.token,{...review,code:fresh(admin)})).status,409);
 assert.equal((await call('auth/moderation/decisions',null,undefined,'GET',portal.accessToken)).status,401);
 assert.equal((await call('profiles/me',man.token)).status,401,'Old sessions stay revoked after lift');
 const login=await call('auth/login',null,{email:man.email,password});assert.equal(login.status,200);man.token=login.data.token;assert.equal((await photoFile()).status,200);
 portal=(await call('auth/moderation/access',null,{email:man.email,password})).data;
 const closed=(await call('auth/moderation/decisions',null,undefined,'GET',portal.accessToken)).data;assert.equal(closed.restricted,false);assert.equal(closed.items.find(c=>c.id===id).appeal.status,'granted');
 const exported=privateExport(adb,'auth',man.id);assert.ok(JSON.stringify(exported).includes(appealBody.body));assert.ok(!JSON.stringify(exported).includes('PRIVATE INTERNAL'));assert.ok(!JSON.stringify(exported).includes('PRIVATE APPEAL'));
 assert.equal((await call('auth/moderation/close',null,{},'POST',portal.accessToken)).status,200);assert.equal((await call('auth/privacy',portal.privacySession.token)).status,401);
 // Expiry is enforced from the stored deadline, without a worker or resurrecting sessions.
 const second=await decide(admin,{...body,clientId:randomUUID()});assert.equal(second.status,200);adb.prepare('UPDATE moderation_cases SET until_at=? WHERE id=?').run(Date.now()-1,second.data.id);
 assert.equal((await call('profiles/me',man.token)).status,401);assert.equal((await call('auth/login',null,{email:man.email,password})).status,200);
 // An Admin can ban, and an independently denied appeal keeps the ban active.
 const banned=await decide(admin,{...body,clientId:randomUUID(),action:'ban'});assert.equal(banned.status,200);assert.equal((await call('auth/login',null,{email:man.email,password})).status,403);
 const banPortal=(await call('auth/moderation/access',null,{email:man.email,password})).data;assert.equal((await call(`auth/moderation/cases/${banned.data.id}/appeal`,null,appealBody,'POST',banPortal.accessToken)).status,200);
 const denied=await call(`auth/moderation/staff/cases/${banned.data.id}/appeal`,security.token,{...review,outcome:'deny',response:'The independent review confirms that this policy decision remains in place.',code:fresh(security)});assert.equal(denied.status,200);assert.equal((await call('auth/login',null,{email:man.email,password})).status,403);
 assert.equal((await call('auth/moderation/decisions',null,undefined,'GET',banPortal.accessToken)).data.items[0].appeal.status,'denied');
 assert.equal((await call(`auth/moderation/staff/cases/${banned.data.id}/lift`,security.token,{...review,version:0,response:'A later review lifts this restriction. Please sign in again.',code:fresh(security)})).status,200);
 // Staff identities cannot be sanctioned through this member workflow.
 rdb.prepare('UPDATE reports SET subject=? WHERE id=?').run(admin.id,report);assert.equal((await decide(security,{...body,clientId:randomUUID()})).status,403);
 // No decision is committed when the live role authority is unavailable.
 await new Promise(resolve=>{rel.once('exit',resolve);rel.kill();});const before=adb.prepare('SELECT count(*) AS n FROM moderation_cases').get().n;
 assert.equal((await decide(admin,{...body,clientId:randomUUID()})).status,503);assert.equal(adb.prepare('SELECT count(*) AS n FROM moderation_cases').get().n,before);
 // Records survive auth restart, and access tokens never appear as cleartext in storage.
 assert.equal(adb.prepare('SELECT count(*) AS n FROM moderation_audit WHERE case_id=?').get(id).n,3);
 assert.equal(adb.prepare('SELECT token_hash FROM moderation_access WHERE account=?').get(other.id).token_hash.includes(foreign.accessToken),false);
 await new Promise(resolve=>{auth.once('exit',resolve);auth.kill();});await start('auth');assert.equal((await call('auth/login',null,{email:man.email,password})).status,200);
});
