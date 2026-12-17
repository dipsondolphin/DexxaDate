import {test} from 'node:test';
import {platformPrivacyFixture} from './platform-privacy-fixture.mjs';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {hotp} from '../services/mfa-crypto.mjs';

test('durable private background exports: paging, restart, retry, streaming, MFA, expiry and deletion',{timeout:60000},async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'solace-export-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[];
 const ports={gateway:19900,auth:19901,relationships:19902,profiles:19903,referrals:19904,membership:19905,global:19906,hospitality:19907,web:19908};let db,rel;
 const platform=await platformPrivacyFixture(secret,'http://127.0.0.1:19901');t.after(platform.close);
 const env={...process.env,PLATFORM_PRIVACY_ENABLED:'true',PLATFORM_API_URL:platform.origin,TOKEN_SECRET:secret,PRIVACY_EXPORT_KEY:key,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:19908',HOST:'127.0.0.1',AUTH_URL:'http://127.0.0.1:19901',PROFILE_URL:'http://127.0.0.1:19903',RELATIONSHIP_URL:'http://127.0.0.1:19902',REFERRAL_URL:'http://127.0.0.1:19904',MEMBERSHIP_URL:'http://127.0.0.1:19905',GLOBAL_URL:'http://127.0.0.1:19906',HOSPITALITY_URL:'http://127.0.0.1:19907',GATEWAY_URL:'http://127.0.0.1:19900'};
 t.after(async()=>{db?.close();rel?.close();const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir())+path.sep+'solace-export-'));await rm(directory,{recursive:true,force:true});});
 async function start(service){const child=spawn(process.execPath,[service==='web'?'server.mjs':`services/${service}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...env,PORT:String(ports[service]),WEB_PORT:String(ports.web),DB_PATH:path.join(directory,service+'.sqlite')}});children.push(child);let error='';child.stderr.on('data',v=>error+=v);for(let i=0;i<120;i++){try{if((await fetch(`http://127.0.0.1:${ports[service]}/${service==='web'?'':'health'}`)).ok)return child;}catch{}if(child.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Service did not start');}
 async function stop(child){const done=new Promise(r=>child.once('exit',r));child.kill();await done;}
 let auth=await start('auth');await start('relationships');let profile=await start('profiles');for(const name of ['referrals','membership','global','hospitality','gateway','web'])await start(name);
 async function call(route,token,body,method=body?'POST':'GET'){const r=await fetch('http://127.0.0.1:19908/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:r.status,data:await r.json()};}
 const person={email:'export-owner@example.test',password:'Fictional-export-password-2026!',gender:'woman',age:30};let token=(await call('auth/register',null,person)).data.token;
 const other=(await call('auth/register',null,{...person,email:'other-export@example.test',gender:'man'})).data.token,account=JSON.parse(Buffer.from(token.split('.')[0],'base64url')).sub,peer=JSON.parse(Buffer.from(other.split('.')[0],'base64url')).sub;
 const signed=claims=>fixtureToken(directory,secret,claims),worker=signed({sub:'export-worker',scope:'export-worker'});
 async function run(){const r=await fetch(env.AUTH_URL+'/internal/exports/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+worker},body:'{}'});assert.equal(r.status,200);return r.json();}
 db=new DatabaseSync(path.join(directory,'auth.sqlite'));rel=new DatabaseSync(path.join(directory,'relationships.sqlite'));
 db.exec('BEGIN');const audit=db.prepare('INSERT INTO auth_audit(account,event,reference,created_at) VALUES(?,?,?,?)');for(let i=0;i<1205;i++)audit.run(account,'bulk-test','ORIGINAL-'+i,'2026-11-06');audit.run(peer,'bulk-test','OTHER PRIVATE RECORD','2026-11-06');db.exec('COMMIT');
 assert.equal((await call('auth/privacy/exports',token,{password:'wrong-password-value'})).status,403);
 let requested=await call('auth/privacy/exports',token,{password:person.password});assert.equal(requested.status,200);const id=requested.data.id;assert.equal(requested.data.status,'queued');
 assert.equal((await call('auth/privacy/exports',token,{password:person.password})).status,409);assert.deepEqual((await call('auth/privacy/exports',other)).data.items,[]);
 assert.equal((await call(`auth/privacy/exports/${id}/download`,other,{password:person.password})).status,404);
 assert.equal((await call('auth/internal/exports/run',worker,{})).status,403);
 let direct=await fetch(env.PROFILE_URL+'/internal/privacy-export/snapshot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}'});assert.equal(direct.status,403);
 direct=await fetch(env.PROFILE_URL+'/internal/privacy-export/snapshot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+signed({sub:'export-coordinator',scope:'export-snapshot',account,job:id,lease:'forged'})},body:JSON.stringify({key,page:0})});assert.equal(direct.status,503);
 // Exercise the actual stateless worker CLI, then verify the immutable auth snapshot.
 const cli=await promisify(execFile)(process.execPath,['scripts/export-worker.mjs'],{env,windowsHide:true});assert.ok(cli.stdout.includes('"processed":true'));
 audit.run(account,'late-test','ADDED AFTER SNAPSHOT','2026-11-06');db.prepare("UPDATE auth_audit SET reference='EDITED AFTER SNAPSHOT' WHERE account=? AND reference='ORIGINAL-1000'").run(account);
 while(db.prepare('SELECT cursor FROM privacy_export_jobs WHERE id=?').get(id).cursor===0)await run();
 await stop(profile);for(let i=0;i<5;i++){db.prepare('UPDATE privacy_export_jobs SET next_attempt=0 WHERE id=?').run(id);await run();}
 assert.equal(db.prepare('SELECT status FROM privacy_export_jobs WHERE id=?').get(id).status,'failed');assert.equal((await call('auth/privacy/exports',token)).data.items[0].canRetry,true);assert.equal((await call(`auth/privacy/exports/${id}/download`,token,{password:person.password})).status,409);
 assert.equal((await call(`auth/privacy/exports/${id}/retry`,token,{password:person.password})).status,200);
 await stop(auth);auth=await start('auth');profile=await start('profiles');
 const pair=await Promise.all([run(),run()]);assert.equal(pair.filter(x=>x.processed).length,1);
 // Expired leases recover after restart without duplicating a collected page.
 db.prepare("UPDATE privacy_export_jobs SET status='running',lease='abandoned',lease_until=0 WHERE id=?").run(id);
 for(let i=0;i<30&&db.prepare('SELECT status FROM privacy_export_jobs WHERE id=?').get(id).status!=='ready';i++)await run();
 const ready=(await call('auth/privacy/exports',token)).data.items[0];assert.equal(ready.status,'ready');assert.equal(ready.completedStores,7);assert.ok(ready.records>1205);
 const download=await fetch('http://127.0.0.1:19908/api/auth/privacy/exports/'+id+'/download',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({password:person.password})});assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'application/gzip');assert.equal(download.headers.get('cache-control'),'no-store');assert.match(download.headers.get('content-disposition'),/attachment; filename="solace-personal-data-/);
 const raw=gunzipSync(Buffer.from(await download.arrayBuffer())).toString(),lines=raw.trimEnd().split('\n').map(JSON.parse);assert.equal(lines[0].complete,true);assert.equal(lines.filter(x=>x.service==='platform').length,1);assert.equal(lines[0].stores.length,7);assert.equal(lines.filter(x=>x.dataset==='securityActivity'&&x.data.event==='bulk-test').length,1205);assert.ok(raw.includes('ORIGINAL-1000'));for(const excluded of ['ADDED AFTER SNAPSHOT','EDITED AFTER SNAPSHOT','OTHER PRIVATE RECORD','token_hash','key_envelope',person.password])assert.ok(!raw.includes(excluded),excluded);
 const stored=db.prepare('SELECT payload FROM privacy_export_chunks WHERE job=? LIMIT 1').get(id);assert.ok(!Buffer.from(stored.payload).includes(Buffer.from('ORIGINAL')));
 // Stored corruption must fail before a single download byte is exposed.
 db.prepare('UPDATE privacy_export_chunks SET hash=? WHERE job=? AND service=? AND page=0').run('0'.repeat(64),id,'auth');const corrupt=await call(`auth/privacy/exports/${id}/download`,token,{password:person.password});assert.equal(corrupt.status,409);assert.equal(db.prepare('SELECT key_envelope FROM privacy_export_jobs WHERE id=?').get(id).key_envelope,null);
 assert.equal((await call('auth/privacy/exports',token)).data.items[0].canRetry,false);await call(`auth/privacy/exports/${id}/cancel`,token,{});
 const setup=(await call('auth/mfa/setup',token,{password:person.password})).data,enabled=(await call('auth/mfa/enable',token,{password:person.password,code:hotp(setup.secret,Math.floor(Date.now()/30000))})).data;token=enabled.session.token;
 assert.equal((await call('auth/privacy/exports',token,{password:person.password})).status,403);const recovery=enabled.recoveryCodes;
 requested=await call('auth/privacy/exports',token,{password:person.password,code:recovery[0]});assert.equal(requested.status,200);const second=requested.data.id;
 assert.equal((await call('auth/privacy/exports',token,{password:person.password,code:recovery[0]})).status,403);
 db.prepare('UPDATE privacy_export_jobs SET expires_at=? WHERE id=?').run(Date.now()-1,second);const expired=(await call('auth/privacy/exports',token)).data.items.find(x=>x.id===second);assert.equal(expired.status,'expired');assert.equal(db.prepare('SELECT key_envelope FROM privacy_export_jobs WHERE id=?').get(second).key_envelope,null);
 requested=await call('auth/privacy/exports',token,{password:person.password,code:recovery[1]});assert.equal(requested.status,200);const third=requested.data.id;for(let i=0;i<40&&db.prepare('SELECT status FROM privacy_export_jobs WHERE id=?').get(third).status!=='ready';i++)await run();
 assert.equal(db.prepare('SELECT status FROM privacy_export_jobs WHERE id=?').get(third).status,'ready');
 assert.equal((await call(`auth/privacy/exports/${third}/download`,token,{password:person.password})).status,403);
 assert.equal((await call(`auth/privacy/exports/${third}/download`,token,{password:person.password,code:recovery[1]})).status,403);
 const mfaDownload=await fetch('http://127.0.0.1:19908/api/auth/privacy/exports/'+third+'/download',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({password:person.password,code:recovery[3]})});assert.equal(mfaDownload.status,200);assert.ok(gunzipSync(Buffer.from(await mfaDownload.arrayBuffer())).length>1000);
 const deleted=await call('auth/privacy/deletion',token,{password:person.password,code:recovery[2],confirmation:'REQUEST ACCOUNT DELETION'});assert.equal(deleted.status,200);assert.equal(db.prepare('SELECT key_envelope FROM privacy_export_jobs WHERE id=?').get(third).key_envelope,null);assert.equal(db.prepare('SELECT count(*) AS n FROM privacy_export_chunks WHERE account=?').get(account).n,0);assert.equal((await call(`auth/privacy/exports/${third}/download`,token,{password:person.password,code:recovery[3]})).status,401);
 // Global credential changes invalidate queued files even for a newly signed-in session.
 const peerJob=(await call('auth/privacy/exports',other,{password:person.password})).data.id;await run();
 const changed='Fictional-rotated-export-password-2026!';assert.equal((await call('auth/password',other,{currentPassword:person.password,newPassword:changed})).status,200);
 const peerToken=(await call('auth/login',null,{email:'other-export@example.test',password:changed})).data.token;assert.equal((await call('auth/privacy/exports',peerToken)).data.items.find(x=>x.id===peerJob).status,'cancelled');assert.equal(db.prepare('SELECT count(*) AS n FROM privacy_export_chunks WHERE account=?').get(peer).n,0);
 for(let i=0;i<4;i++){const r=await call('auth/privacy/exports',peerToken,{password:changed});assert.equal(r.status,200);assert.equal((await call(`auth/privacy/exports/${r.data.id}/cancel`,peerToken,{})).status,200);assert.equal(db.prepare('SELECT key_envelope FROM privacy_export_jobs WHERE id=?').get(r.data.id).key_envelope,null);}
 assert.equal((await call('auth/privacy/exports',peerToken,{password:changed})).status,429);

});
