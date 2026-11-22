import {fixtureToken} from './identity-fixture.mjs';
import{test}from'node:test';
import assert from'node:assert/strict';
import{spawn}from'node:child_process';
import{mkdtemp,rm}from'node:fs/promises';
import{tmpdir}from'node:os';
import path from'node:path';
import{randomBytes,createHmac}from'node:crypto';
import{fileURLToPath}from'node:url';
import{request}from'node:http';
const root=fileURLToPath(new URL('../',import.meta.url));
test('account journey, authorization and service failure isolation',{timeout:30000},async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'solace-integration-')),secret=randomBytes(48).toString('hex'),children=[];
 const ports={auth:18411,profiles:18413,relationships:18412,gateway:18410,referrals:18414,membership:18415};
 t.after(async()=>{const exits=children.map(c=>c.exitCode!==null||c.signalCode!==null?Promise.resolve():new Promise(resolve=>c.once('exit',resolve)));for(const c of children)c.kill();await Promise.all(exits);await rm(directory,{recursive:true,force:true});});
 async function start(service){const child=spawn(process.execPath,[`services/${service}.mjs`],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,PORT:String(ports[service]),HOST:'127.0.0.1',SERVICE:service,DB_PATH:path.join(directory,service+'.sqlite'),AUTH_URL:`http://127.0.0.1:${ports.auth}`,PROFILE_URL:`http://127.0.0.1:${ports.profiles}`,RELATIONSHIP_URL:`http://127.0.0.1:${ports.relationships}`,REFERRAL_URL:`http://127.0.0.1:${ports.referrals}`,MEMBERSHIP_URL:`http://127.0.0.1:${ports.membership}`}});children.push(child);let output='';child.stderr.on('data',v=>output+=v);for(let i=0;i<80;i++){try{const r=await fetch(`http://127.0.0.1:${ports[service]}/health`);if(r.ok)return child;}catch{}if(child.exitCode!==null)throw new Error(output);await new Promise(r=>setTimeout(r,50));}throw new Error(`${service} did not become healthy: ${output}`);}
 await start('referrals');await start('membership');await start('auth');const profilesProcess=await start('profiles');let relationshipsProcess=await start('relationships');await start('gateway');
 async function call(route,{token,body,method=body?'POST':'GET'}={}){const response=await fetch(`http://127.0.0.1:${ports.gateway}/api/`+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return{status:response.status,data:await response.json()};}
 const body={email:'woman@example.test',password:'a-long-unique-test-password',gender:'woman',age:27};
 assert.equal((await call('auth/register',{body:{...body,age:17}})).status,400);
 const registered=await call('auth/register',{body});assert.equal(registered.status,200);const token=registered.data.token;
 const duplicate=await call('auth/register',{body:{...body,email:body.email.toUpperCase(),password:'a-different-long-test-password'}});
 assert.equal(duplicate.status,409);
 assert.match(duplicate.data.error,/sign in or reset your password/);
 assert.equal(duplicate.data.token,undefined);
 assert.equal((await call('profiles/me')).status,401);
 assert.equal((await call('profiles/me',{token})).data,null);
 const saved=await call('profiles/me',{token,method:'PUT',body:{name:'Amara',bio:'Kindness and curiosity.',verified:true,gender:'man'}});
 assert.equal(saved.data.name,'Amara');assert.equal(saved.data.verified,0);assert.equal(saved.data.gender,'woman');
 assert.equal((await call('profiles',{token})).status,403);
 assert.equal((await call('auth/login',{body:{...body,password:'wrong-password-long'}})).status,401);
 const login=await call('auth/login',{body});assert.equal(login.status,200);
 assert.equal((await call('profiles/me',{token:login.data.token})).data.name,'Amara');
 const stranger=await call('auth/register',{body:{...body,email:'other@example.test',gender:'man'}});
 assert.equal((await call('profiles/me',{token:stranger.data.token})).data,null);
 assert.deepEqual((await call('relationships/connections',{token})).data,[]);
 assert.equal((await call('relationships/connections/missing/messages',{token})).status,404);
 const signed=payload=>{const b=Buffer.from(JSON.stringify(payload)).toString('base64url');return b+'.'+createHmac('sha256',secret).update(b).digest('base64url');};
 for(const payload of[{sub:'x'},{sub:'x',exp:'tomorrow'},{sub:'x',exp:Math.floor(Date.now()/1000)}])assert.equal((await call('profiles/me',{token:signed(payload)})).status,401);
 // Test-only issuer fixtures; the public API has no verification bypass.
 const woman=fixtureToken(directory,secret,{sub:'verified-woman',gender:'woman',verified:true,exp:Math.floor(Date.now()/1000)+60});
 const man=fixtureToken(directory,secret,{sub:'verified-man',gender:'man',verified:true,exp:Math.floor(Date.now()/1000)+60});
 await call('profiles/me',{token:woman,method:'PUT',body:{name:'W',bio:'Woman fixture for relationship testing.'}});
 await call('profiles/me',{token:man,method:'PUT',body:{name:'M',bio:'Man fixture for relationship testing.'}});
 assert.equal((await call('relationships/connections',{token:man,body:{recipient:'verified-woman'}})).status,403);
 assert.equal((await call('relationships/connections',{token,body:{recipient:'verified-man'}})).status,403);
 const connection=await call('relationships/connections',{token:woman,body:{recipient:'verified-man'}});assert.equal(connection.status,200);
 const id=connection.data.id;
 assert.equal((await call(`relationships/connections/${id}/messages`,{token:woman,body:{text:'Hello'}})).status,403);
 assert.equal((await call(`relationships/connections/${id}/accept`,{token:woman,body:{}})).status,403);
 assert.equal((await call(`relationships/connections/${id}/accept`,{token:man,body:{}})).status,200);
 assert.equal((await call(`relationships/connections/${id}/messages`,{token:man,body:{text:'First?'}})).status,403);
 assert.equal((await call(`relationships/connections/${id}/messages`,{token:woman,body:{text:'A thoughtful hello'}})).status,200);
 assert.equal((await call(`relationships/connections/${id}/messages`,{token:man,body:{text:'Hello back'}})).status,200);
 assert.equal((await call(`relationships/connections/${id}/messages`,{token})).status,404);
 assert.equal((await call(`relationships/connections/${id}/messages`,{token:woman})).data.length,2);
 // A report can atomically block a member and end the connection.
 assert.equal((await call(`relationships/connections/${id}/report`,{token,body:{reason:'other',details:'Not a participant'}})).status,404);
 assert.equal((await call(`relationships/connections/${id}/report`,{token:woman,body:{reason:'invented',details:''}})).status,400);
 assert.equal((await call(`relationships/connections/${id}/report`,{token:woman,body:{reason:'other',details:'',block:'yes'}})).status,400);
 const report=await call(`relationships/connections/${id}/report`,{token:woman,body:{reason:'financial-solicitation',details:'A fictional test report.',block:true}});
 assert.equal(report.status,200);assert.equal(report.data.reviewAvailable,false);
 assert.equal((await call('relationships/blocks',{token:woman})).data[0].subject,'verified-man');
 assert.deepEqual((await call('relationships/blocks',{token:man})).data,[]);
 assert.equal((await call('relationships/reports',{token:woman})).data.length,1);
 assert.deepEqual((await call('relationships/reports',{token:man})).data,[]);
 for(const participant of[woman,man]){
  assert.equal((await call(`relationships/connections/${id}/messages`,{token:participant,body:{text:'Must not deliver'}})).status,403);
  assert.equal((await call(`relationships/connections/${id}/messages`,{token:participant})).status,403);
 }
 assert.equal((await call('relationships/connections',{token:woman,body:{recipient:'verified-man'}})).status,403);
 assert.equal((await call('profiles',{token:woman})).data.some(p=>p.id==='verified-man'),false);
 assert.equal((await call('profiles',{token:man})).data.some(p=>p.id==='verified-woman'),false);
 assert.equal((await call('relationships/internal/exclusions',{token:woman})).status,404);
 // Safety records survive a service restart.
 const relationshipExit=new Promise(resolve=>relationshipsProcess.once('exit',resolve));relationshipsProcess.kill();await relationshipExit;relationshipsProcess=await start('relationships');
 assert.equal((await call('relationships/blocks',{token:woman})).data.length,1);
 assert.equal((await call('relationships/reports',{token:woman})).data.length,1);
 // One account cannot remove another account's block.
 await call('relationships/blocks/verified-woman',{token:man,method:'DELETE'});
 assert.equal((await call('relationships/blocks',{token:woman})).data.length,1);
 assert.equal((await call('relationships/blocks/verified-man',{token:woman,method:'DELETE'})).status,200);
 assert.equal((await call('relationships/blocks',{token:woman})).data.length,0);
 assert.equal((await call('relationships/connections',{token:woman,body:{recipient:'verified-man'}})).status,409);
 assert.equal((await call(`relationships/connections/${id}/messages`,{token:woman,body:{text:'Still closed'}})).status,403);
 // Declining an interest is final and only its recipient can decline it.
 const man2=fixtureToken(directory,secret,{sub:'verified-man-two',gender:'man',verified:true,exp:Math.floor(Date.now()/1000)+60});
 await call('profiles/me',{token:man2,method:'PUT',body:{name:'M2',bio:'Second fixture for relationship testing.'}});
 const pending=await call('relationships/connections',{token:woman,body:{recipient:'verified-man-two'}});
 assert.equal((await call(`relationships/connections/${pending.data.id}/decline`,{token:woman,body:{}})).status,403);
 assert.equal((await call(`relationships/connections/${pending.data.id}/decline`,{token:man2,body:{}})).status,200);
 assert.equal((await call(`relationships/connections/${pending.data.id}/accept`,{token:man2,body:{}})).status,403);
 assert.equal((await call(`relationships/connections/${pending.data.id}/close`,{token:stranger.data.token,body:{}})).status,404);
 // A message whose upload began before a block must not slip through afterward.
 const man3=fixtureToken(directory,secret,{sub:'verified-man-three',gender:'man',verified:true,exp:Math.floor(Date.now()/1000)+60});
 await call('profiles/me',{token:man3,method:'PUT',body:{name:'M3',bio:'Third fixture for relationship testing.'}});
 const racing=await call('relationships/connections',{token:woman,body:{recipient:'verified-man-three'}});
 await call(`relationships/connections/${racing.data.id}/accept`,{token:man3,body:{}});
 let upload;
 const delivered=new Promise((resolve,reject)=>{upload=request(`http://127.0.0.1:${ports.relationships}/connections/${racing.data.id}/messages`,{method:'POST',headers:{Authorization:'Bearer '+woman,'Content-Type':'application/json'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});upload.on('error',reject);upload.write('{"text":"');});
 await new Promise(resolve=>setTimeout(resolve,50));
 await call(`relationships/connections/${racing.data.id}/block`,{token:man3,body:{}});
 upload.end('A message sent after blocking"}');
 assert.equal(await delivered,403);
 // A held upload must also revalidate the sender's session after its body arrives.
 const man4=fixtureToken(directory,secret,{sub:'verified-man-four',gender:'man',verified:true});
 await call('profiles/me',{token:man4,method:'PUT',body:{name:'M4',bio:'Fourth fixture for relationship testing.'}});
 const liveSession=fixtureToken(directory,secret,{sub:'slow-upload-woman',gender:'woman',verified:true});
 await call('profiles/me',{token:liveSession,method:'PUT',body:{name:'Sender fixture',bio:'Fictional sender for session revocation.'}});
 const sessionRace=await call('relationships/connections',{token:liveSession,body:{recipient:'verified-man-four'}});
 assert.equal(sessionRace.status,200,JSON.stringify(sessionRace.data));
 const raceRoute=`relationships/connections/${sessionRace.data.id}`;
 assert.equal((await call(`${raceRoute}/accept`,{token:man4,body:{}})).status,200);
 let stale;
 const staleResult=new Promise((resolve,reject)=>{stale=request(`http://127.0.0.1:${ports.relationships}/connections/${sessionRace.data.id}/messages`,{method:'POST',headers:{Authorization:'Bearer '+liveSession,'Content-Type':'application/json'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});stale.on('error',reject);stale.write('{"text":"');});
 await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal((await call('auth/logout',{token:liveSession,body:{}})).status,200);
 stale.end('Must not be delivered after sign-out"}');
 assert.equal(await staleResult,401);
 assert.deepEqual((await call(`${raceRoute}/history`,{token:man4})).data.messages,[]);
 // Discovery fails closed if safety filtering cannot run; profile editing stays up.
 const safetyExit=new Promise(resolve=>relationshipsProcess.once('exit',resolve));relationshipsProcess.kill();await safetyExit;
 assert.equal((await call('profiles',{token:woman})).status,503);
 assert.equal((await call('profiles/me',{token:woman})).status,200);
 relationshipsProcess=await start('relationships');
 const exited=new Promise(resolve=>profilesProcess.once('exit',resolve));profilesProcess.kill();await exited;
 assert.equal((await call('profiles/me',{token})).status,503);
 assert.equal((await call('auth/login',{body})).status,200);
 assert.equal((await call('relationships/connections',{token})).status,200);
});
