import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {hotp} from '../services/mfa-crypto.mjs';
test('MFA enrollment, challenges, staff enforcement, recovery, throttling and disable',{timeout:30000},async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'solace-mfa-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],ports={auth:19201,relationships:19202,gateway:19200};let db;
 t.after(async()=>{db?.close();const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);await rm(dir,{recursive:true,force:true});});
 async function start(name){const c=spawn(process.execPath,[`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,MFA_ENCRYPTION_KEY:key,TOKEN_SECRET:secret,HOST:'127.0.0.1',PORT:String(ports[name]),DB_PATH:path.join(dir,name+'.sqlite'),AUTH_URL:'http://127.0.0.1:19201',RELATIONSHIP_URL:'http://127.0.0.1:19202'}});children.push(c);let err='';c.stderr.on('data',v=>err+=v);for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/health`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(err);await new Promise(r=>setTimeout(r,30));}throw Error(err||'Not ready');}
 let auth=await start('auth');await start('relationships');await start('gateway');
 async function call(route,token,body,method=body?'POST':'GET'){const r=await fetch('http://127.0.0.1:19200/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,data:await r.json()};}
 const user={email:'mfa-test@example.test',password:'A-long-MFA-test-password!',gender:'woman',age:30},register=await call('auth/register',null,user);let token=register.data.token;const sub=JSON.parse(Buffer.from(token.split('.')[0],'base64url')).sub;
 const other=(await call('auth/login',null,user)).data.token;
 assert.equal((await call('auth/mfa',token)).data.configured,true);assert.equal((await call('auth/mfa',token)).data.enabled,false);
 assert.equal((await call('auth/mfa/setup',token,{password:'Not-the-current-password!'})).status,403);
 const setup=await call('auth/mfa/setup',token,{password:user.password});assert.equal(setup.status,200);assert.equal(setup.data.secret.length,32);
 db=new DatabaseSync(path.join(dir,'auth.sqlite'));assert.ok(!db.prepare('SELECT secret FROM mfa_factors WHERE account=?').get(sub).secret.includes(setup.data.secret));assert.ok(!('secret'in(await call('auth/mfa',token)).data));
 const initialCode=hotp(setup.data.secret,Math.floor(Date.now()/30000));
 assert.equal((await call('auth/mfa/enable',other,{password:user.password,code:initialCode})).status,409);
 const enabled=await call('auth/mfa/enable',token,{password:user.password,code:initialCode});assert.equal(enabled.status,200);assert.equal(enabled.data.recoveryCodes.length,8);assert.equal(new Set(enabled.data.recoveryCodes).size,8);let codes=enabled.data.recoveryCodes;const preEnrollmentToken=token;token=enabled.data.session.token;assert.notEqual(token,preEnrollmentToken);assert.equal((await call('auth/sessions',preEnrollmentToken)).status,401);
 assert.equal((await call('auth/sessions',other)).status,401);assert.equal((await call('auth/mfa',token)).data.sessionMethod,'totp');
 const staffDb=new DatabaseSync(path.join(dir,'relationships.sqlite'));staffDb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(sub,'global_admin',new Date().toISOString());staffDb.close();assert.equal((await call('relationships/staff/me',token)).status,200);
 // Encryption and enabled state survive an auth-service restart.
 let exit=new Promise(r=>auth.once('exit',r));auth.kill();await exit;auth=await start('auth');assert.equal((await call('auth/mfa',token)).data.enabled,true);
 const challenge=(await call('auth/login',null,user)).data;assert.equal(challenge.mfaRequired,true);assert.equal(challenge.token,undefined);
 assert.equal((await call('relationships/connections',challenge.challenge)).status,401);
 assert.equal((await call('auth/login/mfa',null,{challenge:challenge.challenge,code:'invalid'})).status,403);
 const freshCode=hotp(setup.data.secret,Math.floor(Date.now()/30000)+1),verified=await call('auth/login/mfa',null,{challenge:challenge.challenge,code:freshCode});assert.equal(verified.status,200);assert.ok(verified.data.token);
 assert.equal((await call('auth/login/mfa',null,{challenge:challenge.challenge,code:freshCode})).status,403);
 const second=(await call('auth/login',null,user)).data.challenge;assert.equal((await call('auth/login/mfa',null,{challenge:second,code:freshCode})).status,403);assert.equal((await call('auth/login/mfa',null,{challenge:second,code:codes[0]})).status,200);
 const third=(await call('auth/login',null,user)).data.challenge;assert.equal((await call('auth/login/mfa',null,{challenge:third,code:codes[0]})).status,403);
 const recovered=await call('auth/login/mfa',null,{challenge:third,code:codes[1]});assert.equal(recovered.status,200);assert.equal((await call('relationships/staff/me',recovered.data.token)).status,403);
 assert.equal((await call('auth/mfa/recovery',token,{password:user.password,code:freshCode})).status,403);
 const rotated=await call('auth/mfa/recovery',token,{password:user.password,code:codes[2]});assert.equal(rotated.status,200);const old=codes;codes=rotated.data.recoveryCodes;
 const fourth=(await call('auth/login',null,user)).data.challenge;assert.equal((await call('auth/login/mfa',null,{challenge:fourth,code:old[3]})).status,403);
 // Concurrent redemption of one recovery code succeeds once.
 const fifth=(await call('auth/login',null,user)).data.challenge,results=await Promise.all([call('auth/login/mfa',null,{challenge:fourth,code:codes[0]}),call('auth/login/mfa',null,{challenge:fifth,code:codes[0]})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
 assert.equal((await call('auth/mfa',token)).data.recoveryCodesRemaining,7);
 const pending=(await call('auth/login',null,user)).data.challenge;
 assert.equal((await call('auth/logout-all',token,{password:user.password})).status,200);assert.equal((await call('auth/login/mfa',null,{challenge:pending,code:codes[1]})).status,403);
 const lastChallenge=(await call('auth/login',null,user)).data.challenge,last=(await call('auth/login/mfa',null,{challenge:lastChallenge,code:codes[1]})).data.token;
 assert.equal((await call('auth/mfa/disable',last,{password:user.password,code:codes[2]})).status,200);assert.equal((await call('auth/sessions',last)).status,401);
 let plain=(await call('auth/login',null,user)).data.token;assert.ok(plain);assert.equal((await call('relationships/staff/me',plain)).status,403);assert.equal((await call('auth/mfa',plain)).data.enabled,false);
 const events=(await call('auth/security-events',plain)).data;assert.ok(events.some(e=>e.event==='mfa.disabled'));assert.ok(events.every(e=>!JSON.stringify(e).includes(setup.data.secret)));
 // Expired setup cannot be confirmed; cancellation cannot remove an enabled factor.
 const expiredSetup=(await call('auth/mfa/setup',plain,{password:user.password})).data;db.prepare('UPDATE mfa_factors SET expires_at=0 WHERE account=?').run(sub);assert.equal((await call('auth/mfa/enable',plain,{password:user.password,code:hotp(expiredSetup.secret,Math.floor(Date.now()/30000))})).status,409);
 const nextSetup=(await call('auth/mfa/setup',plain,{password:user.password})).data;const reenabled=await call('auth/mfa/enable',plain,{password:user.password,code:hotp(nextSetup.secret,Math.floor(Date.now()/30000))});assert.equal(reenabled.status,200);plain=reenabled.data.session.token;
 assert.equal((await call('auth/mfa/setup',plain,undefined,'DELETE')).status,200);assert.equal((await call('auth/mfa',plain)).data.enabled,true);
 // A challenge stops after five failures, and fresh challenges do not reset the account-wide limit.
 for(let batch=0;batch<2;batch++){const c=(await call('auth/login',null,user)).data.challenge;assert.ok(c);for(let i=0;i<5;i++)assert.equal((await call('auth/login/mfa',null,{challenge:c,code:'bad'})).status,403);assert.equal((await call('auth/login/mfa',null,{challenge:c,code:'bad'})).status,403);}
 assert.equal((await call('auth/login',null,user)).status,429);
});
