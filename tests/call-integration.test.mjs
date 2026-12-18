import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {privateExport} from '../services/privacy-export.mjs';
import http from 'node:http';
const sdp=(video=false,type='host')=>'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=fingerprint:sha-256 '+Array(32).fill('AB').join(':')+'\r\na=ice-ufrag:abcd\r\na=ice-pwd:abcdefghijklmnopqrstuvwx\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=candidate:1 1 udp 123 192.0.2.10 5000 typ '+type+'\r\n'+(video?'m=video 9 UDP/TLS/RTP/SAVPF 96\r\n':'');
async function system(t,base,{fullJourney=false}={}){
 const root=await mkdtemp(path.join(tmpdir(),'solace-calls-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],dbs=[],ports={gateway:base,auth:base+1,relationships:base+2,profiles:base+3,web:base+8},url='http://127.0.0.1:'+ports.web;
 t.after(async()=>{dbs.forEach(d=>d.close());const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-calls-'));await rm(root,{recursive:true,force:true});});
 if(fullJourney)ports.membership=base+5;
 async function start(name){const c=spawn(process.execPath,[name==='web'?'server.mjs':`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,MEDIA_ENCRYPTION_KEY:key,PRIVACY_EXPORT_KEY:key,HOST:'127.0.0.1',PORT:String(ports[name]),WEB_PORT:String(ports.web),DB_PATH:path.join(root,name+'.sqlite'),AUTH_URL:'http://127.0.0.1:'+ports.auth,RELATIONSHIP_URL:'http://127.0.0.1:'+ports.relationships,PROFILE_URL:'http://127.0.0.1:'+ports.profiles,GATEWAY_URL:'http://127.0.0.1:'+ports.gateway,...(fullJourney?{MEMBERSHIP_URL:'http://127.0.0.1:'+ports.membership,CORE_FINANCIAL_MODE:'legacy',BILLING_MODE:'off'}:{}),...(name==='relationships'?{CALLS_MODE:'test',CALLS_PUBLIC_URL:url,CALLS_TEST_DIRECT_ENABLED:'true',CALLS_TURN_URLS:'turn:relay.example.test:3478?transport=udp',CALLS_TURN_SECRET:'FICTIONAL-TURN-SECRET-'.repeat(4),CALLS_TURN_SEPARATE_CONFIRMED:'true',CALLS_TURN_VALIDATED:'true'}:{})}});children.push(c);let error='';c.stderr.on('data',v=>error+=v);for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+ports[name]+(name==='web'?'/':'/health'))).ok)return c;}catch{}if(c.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Service startup failed');}
 const authProcess=await start('auth');let relationships=await start('relationships');await start('profiles');await start('gateway');await start('web');const open=name=>{const db=new DatabaseSync(path.join(root,name+'.sqlite'));dbs.push(db);return db;},db=open('relationships'),auth=open('auth');
 if(fullJourney)await start('membership');
 const woman=fixtureToken(root,secret,{sub:'call-woman',gender:'woman',verified:true}),man=fixtureToken(root,secret,{sub:'call-man',gender:'man',verified:true}),stranger=fixtureToken(root,secret,{sub:'call-stranger',gender:'man',verified:true});
 if(!fullJourney)db.prepare("INSERT INTO connections(id,initiator,recipient,status,started) VALUES('call-thread','call-woman','call-man','accepted',1),('unstarted','call-woman','call-stranger','accepted',0)").run();
 async function call(route,token=woman,body,method=body?'POST':'GET'){const response=await fetch(url+'/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:response.status,data:await response.json()};}
 const caps=(await call('relationships/calls')).data,consent={consent:true,noticeVersion:caps.noticeVersion,direct:true};
 const invite=(token=woman,extra={})=>call('relationships/connections/call-thread/calls',token,{kind:'voice',clientId:randomUUID(),...consent,...extra});
 const accept=(id,extra={},token=man)=>call('relationships/calls/'+id+'/accept',token,{version:0,...consent,...extra});
 const signal=(id,token,type,description=sdp(),clientId=randomUUID())=>call('relationships/calls/'+id+'/signals',token,{clientId,type,sdp:description});
 return{root,secret,ports,url,db,auth,woman,man,stranger,call,invite,accept,signal,consent,authProcess,async restart(){const done=new Promise(r=>relationships.once('exit',r));relationships.kill();await done;relationships=await start('relationships');}};
}

test('ten fictional members exercise discovery, five matched conversations, voice/video signaling and blocks',{timeout:45000},async t=>{
 const s=await system(t,21060,{fullJourney:true});
 const members=[
  {id:'call-woman',gender:'woman',token:s.woman},
  {id:'call-man',gender:'man',token:s.man},
  {id:'call-stranger',gender:'man',token:s.stranger},
 ];
 for(const [gender,count] of [['woman',4],['man',3]]){
  for(let number=1;number<=count;number++){
   const id=`journey-${gender}-${number}`;
   members.push({id,gender,token:fixtureToken(s.root,s.secret,{sub:id,gender,verified:true})});
  }
 }
 for(const {id,token} of members){
  const saved=await s.call('profiles/me',token,{
   name:'Fictional '+id,bio:'An isolated profile for the mobile journey rehearsal.',
   details:{city:'Fictional Bay',interests:'Art, Travel',allergies:'QA private allergy'},
   sharedFields:['city','interests'],
  },'PUT');
  assert.equal(saved.status,200);
 }
 const women=members.filter(member=>member.gender==='woman');
 const men=members.filter(member=>member.gender==='man');
 assert.equal(women.length,5);
 assert.equal(men.length,5);
 const womenIds=women.map(member=>member.id).sort(),menIds=men.map(member=>member.id).sort();
 for(const viewer of members){
  const discovery=await s.call('profiles/discovery?city=Fictional',viewer.token);
  assert.equal(discovery.status,200);
  assert.deepEqual(discovery.data.items.map(profile=>profile.id).sort(),viewer.gender==='woman'?menIds:womenIds);
  assert.ok(!JSON.stringify(discovery.data).includes('QA private allergy'));
 }
 for(const [index,woman] of women.entries()){
  const man=men[index];
  assert.equal((await s.call('relationships/connections',man.token,{recipient:woman.id})).status,403);
  const interest=await s.call('relationships/connections',woman.token,{recipient:man.id});
  assert.equal(interest.status,200);
  const thread=`relationships/connections/${interest.data.id}`;
  const received=await s.call('relationships/notifications',man.token);
  assert.ok(received.data.items.some(item=>item.kind==='interest'));
  assert.equal((await s.call(`${thread}/accept`,man.token,{})).status,200);
  assert.equal((await s.call(`${thread}/messages`,man.token,{text:'Premature message',clientId:randomUUID()})).status,403);
  assert.equal((await s.call(`${thread}/messages`,woman.token,{text:'A fictional first hello.',clientId:randomUUID()})).status,200);
  assert.equal((await s.call(`${thread}/messages`,man.token,{text:'A fictional reply.',clientId:randomUUID()})).status,200);
  assert.equal((await s.call(`${thread}/history`,woman.token)).data.messages.length,2);

  const kind=index%2===0?'voice':'video';
  const invitation=await s.call(`${thread}/calls`,woman.token,{kind,clientId:randomUUID(),...s.consent});
  assert.equal(invitation.status,200);
  const id=invitation.data.id;
  assert.equal((await s.accept(id,{},man.token)).status,200);
  assert.equal((await s.signal(id,woman.token,'offer',sdp(kind==='video'))).status,200);
  assert.equal((await s.signal(id,man.token,'answer',sdp(kind==='video'))).status,200);
  await s.call('relationships/calls/'+id+'/heartbeat',woman.token,{connected:true});
  assert.equal((await s.call('relationships/calls/'+id+'/heartbeat',man.token,{connected:true})).data.status,'active');
  assert.equal((await s.call(`${thread}/block`,man.token,{})).status,200);
  assert.equal((await s.call('relationships/calls/'+id,woman.token)).data.status,'ended');
  assert.equal((await s.call(`${thread}/messages`,woman.token,{text:'Blocked message',clientId:randomUUID()})).status,403);
 }
 assert.equal(s.db.prepare('SELECT count(*) AS total FROM call_locks').get().total,0);
});
test('call invitations enforce women-first mutual consent, ownership, session binding and immutable media kind',{timeout:45000},async t=>{
 const s=await system(t,21000);assert.equal((await s.invite(s.man)).status,403);assert.equal((await s.invite(s.woman,{consent:false})).status,400);assert.equal((await s.call('relationships/connections/unstarted/calls',s.woman,{kind:'voice',clientId:randomUUID(),...s.consent})).status,403);
 assert.equal((await s.call('relationships/calls',null)).status,401);const scoped=fixtureToken(s.root,s.secret,{sub:'relationship-service',scope:'call-session-status'});assert.equal((await s.call('relationships/calls',scoped)).status,403);assert.equal((await s.call('auth/internal/call-status',s.woman,{sessions:[]})).status,404);
 const clientId=randomUUID(),created=await s.invite(s.woman,{clientId});assert.equal(created.status,200,JSON.stringify(created.data));const id=created.data.id;assert.equal(created.data.status,'ringing');assert.equal((await s.invite(s.woman,{clientId})).data.duplicate,true);assert.equal((await s.invite(s.woman,{clientId,kind:'video'})).status,409);assert.equal((await s.invite()).status,409);assert.equal((await s.call('relationships/calls/'+id,s.stranger)).status,404);assert.equal((await s.call('relationships/calls/'+id+'/ice',s.woman)).status,409);assert.equal((await s.accept(id,{},s.woman)).status,403);assert.equal((await s.accept(id,{version:1})).status,409);
 const accepted=await s.accept(id);assert.equal(accepted.status,200,JSON.stringify(accepted.data));assert.equal(accepted.data.status,'connecting');assert.equal(accepted.data.transport,'direct');const another=fixtureToken(s.root,s.secret,{sub:'call-man',gender:'man',verified:true});assert.equal((await s.accept(id,{},another)).status,409);assert.equal((await s.call('relationships/calls/'+id+'/ice',another)).status,409);
 assert.equal((await s.accept(id)).data.status,'connecting','The original device can confirm an accepted call again');
 assert.equal((await s.signal(id,s.man,'offer')).status,400);assert.equal((await s.signal(id,s.woman,'offer',sdp(true))).status,400);const signalId=randomUUID();assert.equal((await s.signal(id,s.woman,'offer',sdp(),signalId)).status,200);assert.equal((await s.signal(id,s.woman,'offer',sdp(),signalId)).data.duplicate,true);assert.equal((await s.signal(id,s.woman,'offer',sdp()+'a=sendrecv\r\n')).status,409);assert.equal((await s.call('relationships/calls/'+id+'/signals',s.man)).data.description.type,'offer');assert.equal((await s.signal(id,s.man,'answer')).status,200);assert.equal((await s.call('relationships/calls/'+id+'/signals')).data.description.type,'answer');
 await s.call('relationships/calls/'+id+'/heartbeat',s.woman,{connected:true});assert.equal((await s.call('relationships/calls/'+id+'/heartbeat',s.man,{connected:true})).data.status,'active');const raw=JSON.stringify(s.db.prepare('SELECT * FROM call_sessions').all());assert.ok(!raw.includes('v=0'));assert.ok(!raw.includes('192.0.2.10'));assert.ok(!raw.includes('FICTIONAL-TURN-SECRET'));
 const exported=JSON.stringify(await privateExport(s.db,'relationships','call-man'));assert.ok(exported.includes('callHistory'));for(const privateValue of ['caller_session','callee_session','request_hash','ice-pwd','FICTIONAL-TURN-SECRET'])assert.ok(!exported.includes(privateValue));assert.equal((await s.call('relationships/calls/'+id+'/end',another,{})).status,200);assert.equal((await s.call('relationships/calls/'+id+'/signals')).status,409);assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);
});
test('a recipient can require a private relay, credentials are session-bound, and unsupported signaling is rejected',{timeout:45000},async t=>{
 const s=await system(t,21010),r=await s.invite(),id=r.data.id;await s.accept(id,{direct:false});const ice=await s.call('relationships/calls/'+id+'/ice');assert.equal(ice.status,200);assert.equal(ice.data.iceTransportPolicy,'relay');assert.ok(ice.data.iceServers[0].username.endsWith(':caller'));assert.ok(!JSON.stringify(ice.data).includes('FICTIONAL-TURN-SECRET'));assert.equal((await s.signal(id,s.woman,'offer',sdp())).status,400);assert.equal((await s.signal(id,s.woman,'offer',sdp(false,'relay'))).status,200);assert.equal((await s.signal(id,s.man,'answer',sdp(false,'relay'))).status,200);
 assert.equal((await s.accept(id,{direct:true})).status,409);await s.call('relationships/calls/'+id+'/end',s.man,{});assert.equal((await s.call('relationships/calls/'+id+'/ice')).status,409);
});
test('pause, block, identity loss and bound-session revocation terminate call signaling and release busy locks',{timeout:45000},async t=>{
 const s=await system(t,21020),created=await s.invite(),id=created.data.id;await s.accept(id);await s.call('relationships/connections/call-thread/progression',s.woman,{version:0,action:'pause'});assert.equal((await s.call('relationships/calls/'+id)).data.status,'ended');assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);await s.call('relationships/connections/call-thread/progression',s.woman,{version:1,action:'resume'});
 s.db.prepare('UPDATE call_sessions SET created_at=1').run();const second=(await s.invite()).data.id;await s.accept(second);s.auth.prepare('UPDATE identity_attestations SET valid_until=1 WHERE account=?').run('call-man');assert.equal((await s.call('relationships/calls/'+second+'/signals')).status,403);assert.equal(s.db.prepare('SELECT status FROM call_sessions WHERE id=?').get(second).status,'ended');s.auth.prepare('UPDATE identity_attestations SET valid_until=? WHERE account=?').run(Date.now()+86400000,'call-man');
 s.db.prepare('UPDATE call_sessions SET created_at=1').run();const third=(await s.invite()).data.id;await s.accept(third);const sid=JSON.parse(Buffer.from(s.woman.split('.')[0],'base64url')).sid;s.auth.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').run(new Date().toISOString(),createHash('sha256').update(sid).digest('hex'));assert.equal((await s.call('relationships/calls/'+third+'/heartbeat',s.man,{connected:true})).status,403);assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);
});
test('ring timeout, client loss, service restart and authority outage never resume a previous media session',{timeout:45000},async t=>{
 const s=await system(t,21030),first=(await s.invite()).data.id;s.db.prepare('UPDATE call_sessions SET ring_end=1 WHERE id=?').run(first);await s.call('relationships/calls');assert.equal(s.db.prepare('SELECT status FROM call_sessions WHERE id=?').get(first).status,'missed');
 s.db.prepare('UPDATE call_sessions SET created_at=1').run();const second=(await s.invite()).data.id;await s.accept(second);await s.signal(second,s.woman,'offer');await s.restart();assert.equal((await s.call('relationships/calls/'+second)).data.reason,'service_restarted');assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);
 s.db.prepare('UPDATE call_sessions SET created_at=1').run();const third=(await s.invite()).data.id;await s.accept(third);s.db.prepare('UPDATE call_sessions SET caller_seen=1 WHERE id=?').run(third);
 assert.equal((await s.call('relationships/calls/'+third+'/heartbeat',s.woman,{connected:true})).status,409,'A late heartbeat cannot revive an expired lease before the sweep');
 assert.equal((await s.call('relationships/calls/'+third)).data.reason,'connection_lost');
 assert.equal((await s.accept(third)).status,409);assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);
 s.db.prepare('UPDATE call_sessions SET created_at=1').run();const fourth=(await s.invite()).data.id;await s.accept(fourth);const done=new Promise(r=>s.authProcess.once('exit',r));s.authProcess.kill();await done;await new Promise(r=>setTimeout(r,7000));assert.equal(s.db.prepare('SELECT reason FROM call_sessions WHERE id=?').get(fourth).reason,'authority_unavailable');assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);
});

test('a delayed signaling body cannot finish after a participant blocks the call',{timeout:45000},async t=>{
 const s=await system(t,21040),id=(await s.invite()).data.id;assert.equal((await s.accept(id)).status,200);
 const body=JSON.stringify({clientId:randomUUID(),type:'offer',sdp:sdp()});let request;
 const response=new Promise((resolve,reject)=>{request=http.request('http://127.0.0.1:'+s.ports.relationships+'/calls/'+id+'/signals',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+s.woman}},res=>{let data='';res.on('data',v=>data+=v);res.on('end',()=>resolve({status:res.statusCode,data}));});request.on('error',reject);request.write(body.slice(0,30));});
 await new Promise(r=>setTimeout(r,200));assert.equal((await s.call('relationships/connections/call-thread/block',s.man,{})).status,200);request.end(body.slice(30));assert.ok([403,409].includes((await response).status));assert.equal(s.db.prepare('SELECT status FROM call_sessions WHERE id=?').get(id).status,'ended');assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);assert.equal((await s.call('relationships/calls/'+id+'/signals',s.man)).status,409);
});

test('declining keeps signals closed and invitation cooldown and hourly limits are enforced',{timeout:45000},async t=>{
 const s=await system(t,21050),id=(await s.invite()).data.id;assert.equal((await s.call('relationships/calls/'+id+'/decline',s.woman,{})).status,409);assert.equal((await s.call('relationships/calls/'+id+'/decline',s.man,{})).data.status,'declined');assert.equal((await s.call('relationships/calls/'+id+'/ice')).status,409);assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);assert.equal((await s.invite()).status,429);
 const row=s.db.prepare('SELECT * FROM call_sessions WHERE id=?').get(id),fields=Object.keys(row),insert=s.db.prepare('INSERT INTO call_sessions('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')');s.db.prepare('UPDATE call_sessions SET created_at=?').run(Date.now()-100000);for(let i=0;i<5;i++){const clone={...row,id:randomUUID(),client_id:randomUUID(),created_at:Date.now()-100000};insert.run(...fields.map(f=>clone[f]));}assert.equal((await s.invite()).status,429);assert.equal(s.db.prepare('SELECT count(*) n FROM call_locks').get().n,0);
 s.auth.prepare("UPDATE sessions SET access_kind='privacy' WHERE account='call-man'").run();assert.equal((await s.call('relationships/calls',s.man)).status,401);
});
