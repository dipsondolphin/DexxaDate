import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {decryptMail} from '../services/mail-outbox.mjs';
import {hotp} from '../services/mfa-crypto.mjs';
test('email confirmation and recovery are private, single use and preserve MFA',{timeout:30000},async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'solace-email-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],ports={auth:19301,relationships:19302,gateway:19300};let db;
 t.after(async()=>{db?.close();const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);await rm(dir,{recursive:true,force:true});});
 async function start(name,mode='local'){const c=spawn(process.execPath,[`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_MODE:mode,AUTH_EMAIL_KEY:key,AUTH_PUBLIC_URL:'http://127.0.0.1:4173',HOST:'127.0.0.1',PORT:String(ports[name]),DB_PATH:path.join(dir,name+'.sqlite'),AUTH_URL:'http://127.0.0.1:19301',RELATIONSHIP_URL:'http://127.0.0.1:19302'}});children.push(c);let err='';c.stderr.on('data',v=>err+=v);for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/health`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(err);await new Promise(r=>setTimeout(r,30));}throw Error(err||'Not ready');}
 let auth=await start('auth');await start('relationships');await start('gateway');db=new DatabaseSync(path.join(dir,'auth.sqlite'));
 async function call(route,token,body,method=body?'POST':'GET'){const r=await fetch('http://127.0.0.1:19300/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,data:await r.json()};}
 function latest(account,purpose){const row=db.prepare('SELECT m.* FROM auth_mail m JOIN account_actions t ON t.id=m.action_id WHERE t.account=? AND t.purpose=? ORDER BY m.rowid DESC LIMIT 1').get(account,purpose),payload=decryptMail(row.id,row.payload,{key}),link=payload.text.match(/https?:\/\/\S+/)[0];assert.ok(link.startsWith('http://127.0.0.1:4173/#account-action='));return{row,payload,token:new URLSearchParams(new URL(link).hash.slice(1)).get('token')};}
 const user={email:'email-test@example.test',password:'Original-email-test-password!',gender:'woman',age:30};let token=(await call('auth/register',null,user)).data.token;const sub=JSON.parse(Buffer.from(token.split('.')[0],'base64url')).sub;
 assert.equal((await call('auth/email/status')).status,401);assert.equal((await call('auth/email/status',token)).data.verified,false);
 assert.equal((await call('auth/email/request',token,{})).status,200);assert.equal((await call('auth/email/request',token,{})).status,429);
 const verification=latest(sub,'verify');assert.equal(verification.row.status,'local');assert.ok(!verification.row.payload.includes(user.email));assert.ok(!verification.row.payload.includes(verification.token));
 assert.equal((await call('auth/password/reset',null,{token:verification.token,newPassword:'Should-not-become-password!'})).status,400);
 const confirmed=await call('auth/email/confirm',null,{token:verification.token});assert.equal(confirmed.status,200);assert.equal(confirmed.data.source,'local');assert.equal(confirmed.data.identityVerified,false);
 assert.equal((await call('auth/email/confirm',null,{token:verification.token})).status,400);assert.equal((await call('auth/email/status',token)).data.verified,true);assert.equal(db.prepare('SELECT verified FROM accounts WHERE id=?').get(sub).verified,0);
 assert.equal(db.prepare('SELECT payload FROM auth_mail WHERE id=?').get(verification.row.id).payload,'');
 const known=await call('auth/password/forgot',null,{email:user.email}),unknown=await call('auth/password/forgot',null,{email:'unknown@example.test'});assert.deepEqual(known,unknown);assert.equal(known.status,200);assert.ok(!JSON.stringify(known.data).includes(sub));
 const reset=latest(sub,'reset');assert.equal((await call('auth/email/confirm',null,{token:reset.token})).status,400);
 const extra=(await call('auth/login',null,user)).data.token,newPassword='Changed-email-test-password!';
 const results=await Promise.all([call('auth/password/reset',null,{token:reset.token,newPassword}),call('auth/password/reset',null,{token:reset.token,newPassword})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);assert.ok(results.every(r=>!r.data.token));
 assert.equal((await call('relationships/connections',token)).status,401);assert.equal((await call('relationships/connections',extra)).status,401);assert.equal((await call('auth/login',null,user)).status,401);
 token=(await call('auth/login',null,{...user,password:newPassword})).data.token;assert.ok(token);
 db.prepare('DELETE FROM action_requests').run();await call('auth/password/forgot',null,{email:user.email});const older=latest(sub,'reset');db.prepare('DELETE FROM action_requests').run();await call('auth/password/forgot',null,{email:user.email});const newer=latest(sub,'reset');assert.notEqual(older.token,newer.token);assert.equal((await call('auth/password/reset',null,{token:older.token,newPassword:'Never-use-this-password!'})).status,400);
 db.prepare('UPDATE account_actions SET expires_at=0 WHERE id=?').run(newer.row.action_id);assert.equal((await call('auth/password/reset',null,{token:newer.token,newPassword:'Never-use-this-password!'})).status,400);
 db.prepare('DELETE FROM action_requests').run();await call('auth/password/forgot',null,{email:user.email});const stale=latest(sub,'reset');await call('auth/logout-all',token,{password:newPassword});assert.equal((await call('auth/password/reset',null,{token:stale.token,newPassword:'Never-use-this-password!'})).status,400);
 // Password recovery cannot remove or bypass a second factor.
 const mfaUser={...user,email:'mfa-recovery@example.test'};let mfaToken=(await call('auth/register',null,mfaUser)).data.token;const mfaSub=JSON.parse(Buffer.from(mfaToken.split('.')[0],'base64url')).sub;
 const setup=(await call('auth/mfa/setup',mfaToken,{password:mfaUser.password})).data,enabled=(await call('auth/mfa/enable',mfaToken,{password:mfaUser.password,code:hotp(setup.secret,Math.floor(Date.now()/30000))})).data;mfaToken=enabled.session.token;
 const loginChallenge=(await call('auth/login',null,mfaUser)).data;
 const {challenge}=loginChallenge;
 const challengeHash=createHash('sha256').update(challenge).digest('hex');
 assert.equal(loginChallenge.expiresAt,db.prepare('SELECT expires_at FROM mfa_challenges WHERE token_hash=?').get(challengeHash).expires_at*1000);
 await call('auth/password/forgot',null,{email:mfaUser.email});const mfaReset=latest(mfaSub,'reset'),newMfaPassword='New-MFA-recovery-password!';
 assert.equal((await call('auth/password/reset',null,{token:mfaReset.token,newPassword:newMfaPassword})).status,403);
 assert.equal(db.prepare('SELECT used_at FROM account_actions WHERE id=?').get(mfaReset.row.action_id).used_at,null);
 const resetBody={token:mfaReset.token,newPassword:newMfaPassword,code:enabled.recoveryCodes[0],requestId:randomUUID()};
 const accepted=await Promise.all([call('auth/password/reset',null,resetBody),call('auth/password/reset',null,resetBody)]);
 assert.equal(accepted[0].status,200);assert.deepEqual(accepted[1],accepted[0]);assert.ok(!accepted[0].data.token);
 const retry={...resetBody,code:undefined};
 assert.deepEqual(await call('auth/password/reset',null,retry),accepted[0]);
 assert.equal((await call('auth/password/reset',null,{...retry,requestId:randomUUID()})).status,400);
 assert.equal((await call('auth/password/reset',null,{...retry,requestId:undefined})).status,400);
 assert.equal((await call('auth/password/reset',null,{...retry,newPassword:'An-unrelated-test-password!'})).status,400);
 assert.equal(db.prepare("SELECT count(*) AS total FROM auth_audit WHERE event='password.reset' AND reference=?").get(mfaReset.row.action_id).total,1);
 db.prepare('UPDATE account_actions SET expires_at=0 WHERE id=?').run(mfaReset.row.action_id);
 assert.equal((await call('auth/password/reset',null,retry)).status,400);
 assert.equal((await call('auth/sessions',mfaToken)).status,401);assert.equal((await call('auth/login/mfa',null,{challenge,code:enabled.recoveryCodes[1]})).status,403);
 assert.equal(db.prepare('SELECT enabled FROM mfa_factors WHERE account=?').get(mfaSub).enabled,1);
 const next=(await call('auth/login',null,{...mfaUser,password:newMfaPassword})).data;assert.equal(next.mfaRequired,true);assert.equal((await call('auth/login/mfa',null,{challenge:next.challenge,code:enabled.recoveryCodes[0]})).status,403);assert.equal((await call('auth/login/mfa',null,{challenge:next.challenge,code:enabled.recoveryCodes[1]})).status,200);
 // Requests remain generic when throttled or unknown, with no duplicate outbox message.
 const count=db.prepare('SELECT count(*) AS n FROM auth_mail').get().n;for(let i=0;i<4;i++)assert.deepEqual((await call('auth/password/forgot',null,{email:'unknown@example.test'})).data,unknown.data);assert.equal(db.prepare('SELECT count(*) AS n FROM auth_mail').get().n,count);
 const exit=new Promise(r=>auth.once('exit',r));auth.kill();await exit;auth=await start('auth','disabled');assert.equal((await call('auth/email/capabilities')).data.ready,false);assert.deepEqual(await call('auth/password/forgot',null,{email:user.email}),await call('auth/password/forgot',null,{email:'unknown-again@example.test'}));assert.equal((await call('auth/password/forgot',null,{email:user.email})).status,503);
});
