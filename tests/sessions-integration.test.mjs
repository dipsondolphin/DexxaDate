import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

test('revocable sessions, password rotation, ownership and auth outages across services',{timeout:30000},async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'solace-sessions-')),secret=randomBytes(48).toString('hex'),children=[],ports={auth:18901,relationships:18902,profiles:18903,referrals:18904,membership:18905,global:18906,hospitality:18907,gateway:18900};
 let db;
 t.after(async()=>{db?.close();const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);await rm(dir,{recursive:true,force:true});});
 async function start(name){const c=spawn(process.execPath,[`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,HOST:'127.0.0.1',PORT:String(ports[name]),DB_PATH:path.join(dir,name+'.sqlite'),AUTH_URL:'http://127.0.0.1:18901',PROFILE_URL:'http://127.0.0.1:18903',RELATIONSHIP_URL:'http://127.0.0.1:18902',REFERRAL_URL:'http://127.0.0.1:18904',MEMBERSHIP_URL:'http://127.0.0.1:18905',GLOBAL_URL:'http://127.0.0.1:18906',HOSPITALITY_URL:'http://127.0.0.1:18907'}});children.push(c);let err='';c.stderr.on('data',v=>err+=v);for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/health`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(err);await new Promise(r=>setTimeout(r,30));}throw Error(err||'Not ready');}
 let auth=await start('auth');for(const name of Object.keys(ports).filter(n=>n!=='auth'))await start(name);
 async function call(route,token,body,method=body?'POST':'GET',service='gateway'){const r=await fetch(`http://127.0.0.1:${ports[service]}/`+(service==='gateway'?'api/':'')+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,data:await r.json()};}
 const registration={email:'sessions@example.test',password:'Original-local-password-2026!',gender:'woman',age:29};
 const first=(await call('auth/register',null,{...registration,deviceLabel:'First browser'})).data.token;
 const secondSession=(await call('auth/login',null,{...registration,deviceLabel:'Second browser'})).data;
 const second=secondSession.token;
 assert.equal(secondSession.expiresIn,3600);
 assert.equal(secondSession.expiresAt,JSON.parse(Buffer.from(second.split('.')[0],'base64url')).exp*1000);
 const stranger=(await call('auth/register',null,{...registration,email:'stranger@example.test'})).data.token;
 const sessions=(await call('auth/sessions',first)).data;assert.equal(sessions.length,2);assert.equal(sessions.filter(s=>s.current).length,1);assert.equal(sessions.find(s=>s.current).label,'First browser');assert.ok(sessions.every(s=>!('token_hash'in s)&&!('sid'in s)));
 assert.equal(sessions.find(s=>!s.current).expires_at*1000,secondSession.expiresAt);
 const remote=sessions.find(s=>!s.current);
 assert.equal((await call('auth/sessions/'+remote.id,stranger,undefined,'DELETE')).status,404);
 assert.equal((await call('auth/sessions/'+remote.id,first,undefined,'DELETE')).status,200);
 assert.equal((await call('auth/sessions',second)).status,401);
 const paths={relationships:'connections',profiles:'profiles/me',referrals:'me',membership:'me',global:'rates?currency=USD',hospitality:'bookings'};
 for(const [service,route]of Object.entries(paths)){assert.equal((await call(route,second,undefined,'GET',service)).status,401,service+' rejects a revoked session');assert.equal((await call(service+'/'+(service==='profiles'?'me':route),first)).status,200,service+' accepts an active session');}
 const sign=data=>{const b=Buffer.from(JSON.stringify({...data,exp:Math.floor(Date.now()/1000)+900})).toString('base64url');return b+'.'+createHmac('sha256',secret).update(b).digest('base64url');};
 const sub=JSON.parse(Buffer.from(first.split('.')[0],'base64url')).sub;
 assert.equal((await call('relationships/connections',sign({sub,gender:'woman',verified:true}))).status,401);
 assert.equal((await call('relationships/connections',sign({sub,sid:randomBytes(32).toString('base64url')}))).status,401);
 assert.equal((await call('auth/internal/session',first,{token:first})).status,404);
 assert.equal((await call('internal/session',first,{token:first},'POST','auth')).status,403);
 assert.equal((await call('relationships/connections',sign({sub:'gateway-service',scope:'gateway'}))).status,403);
 assert.equal((await call('auth/logout-all',first,{password:'Wrong-password-2026!'})).status,403);assert.equal((await call('auth/sessions',first)).status,200);
 const third=(await call('auth/login',null,registration)).data.token;
 assert.equal((await call('auth/logout-all',first,{password:registration.password})).status,200);
 for(const token of[first,second,third])assert.equal((await call('relationships/connections',token)).status,401);
 const fourth=(await call('auth/login',null,registration)).data.token,fifth=(await call('auth/login',null,registration)).data.token,newPassword='Changed-local-password-2026!';
 assert.equal((await call('auth/password',fourth,{currentPassword:registration.password,newPassword:registration.password})).status,400);
 assert.equal((await call('auth/password',fourth,{currentPassword:registration.password,newPassword})).status,200);
 assert.equal((await call('auth/sessions',fifth)).status,401);assert.equal((await call('auth/sessions',fourth)).status,401);
 assert.equal((await call('auth/login',null,registration)).status,401);
 const final=(await call('auth/login',null,{...registration,password:newPassword})).data.token;assert.equal((await call('auth/sessions',final)).status,200);
 const events=(await call('auth/security-events',final)).data;assert.ok(events.some(e=>e.event==='password.changed'));assert.ok(events.every(e=>!JSON.stringify(e).includes(newPassword)));
 // Cooldowns use the same responses for known and unknown addresses.
 const targeted=['stranger@example.test','unknown@example.test'];
 const failedLogin=email=>call('auth/login',null,{email,password:'Incorrect-cooldown-password!'});
 for(let i=0;i<5;i++){
  const outcomes=await Promise.all(targeted.map(failedLogin));
  assert.equal(outcomes[0].status,401);assert.deepEqual(outcomes[0],outcomes[1]);
 }
 db=new DatabaseSync(path.join(dir,'auth.sqlite'));

 const attempts=db.prepare('SELECT login_key,failures,retry_at-last_failure AS delay FROM login_attempts').all();
 assert.equal(attempts.length,2);
 assert.ok(attempts.every(row=>/^[0-9a-f]{64}$/.test(row.login_key)&&row.failures===5&&row.delay===2));
 // Keep the persisted window deterministic across a slow test process restart.
 db.prepare('UPDATE login_attempts SET retry_at=?').run(Math.floor(Date.now()/1000)+60);
 // Authority state survives process restarts with the same signing key.
 let exited=new Promise(r=>auth.once('exit',r));auth.kill();await exited;
 assert.equal((await call('relationships/connections',final)).status,503);assert.equal((await call('connections',final,undefined,'GET','relationships')).status,503);
 assert.equal((await call('membership/catalog')).status,200);
 auth=await start('auth');assert.equal((await call('auth/sessions',final)).status,200);assert.equal((await call('auth/sessions',first)).status,401);
 const blocked=await Promise.all(targeted.map(email=>failedLogin(email.toUpperCase())));
 assert.equal(blocked[0].status,429);assert.deepEqual(blocked[0],blocked[1]);
 assert.equal((await call('auth/login',null,{...registration,email:targeted[0]})).status,429);
 db.prepare('UPDATE login_attempts SET retry_at=0').run();
 assert.equal((await failedLogin(targeted[0])).status,401);
 assert.equal(db.prepare('SELECT retry_at-last_failure AS delay FROM login_attempts WHERE failures=6').get().delay,4);
 db.prepare('UPDATE login_attempts SET retry_at=0').run();
 assert.equal((await call('auth/login',null,{...registration,email:targeted[0]})).status,200);
 assert.equal(db.prepare('SELECT count(*) AS total FROM login_attempts').get().total,1);
 const finalId=(await call('auth/sessions',final)).data.find(session=>session.current).id;
 const logout=await call('auth/logout',final,{});
 assert.equal(logout.status,200);assert.deepEqual(await call('auth/logout',final,{}),logout);
 assert.equal((await call('auth/logout',sign({sub,sid:randomBytes(32).toString('base64url')}),{})).status,401);
 assert.equal((await call('relationships/connections',final)).status,401);
 assert.equal(db.prepare("SELECT count(*) AS total FROM auth_audit WHERE event='session.revoked' AND reference=?").get(finalId).total,1);
 const expired=(await call('auth/login',null,{...registration,password:newPassword})).data.token;
 db.prepare('UPDATE sessions SET expires_at=0 WHERE account=?').run(sub);assert.equal((await call('relationships/connections',expired)).status,401);
});
