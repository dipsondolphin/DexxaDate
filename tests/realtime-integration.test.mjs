import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {privateExport} from '../services/privacy-export.mjs';

async function system(t,base){
 const root=await mkdtemp(path.join(tmpdir(),'solace-realtime-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],streams=[],dbs=[],ports={gateway:base,auth:base+1,relationships:base+2,profiles:base+3,web:base+8},url='http://127.0.0.1:'+ports.web;
 t.after(async()=>{streams.forEach(s=>s.close());await Promise.all(streams.map(s=>s.finished));dbs.forEach(d=>d.close());const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-realtime-'));await rm(root,{recursive:true,force:true});});
 async function start(name){const c=spawn(process.execPath,[name==='web'?'server.mjs':`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,MEDIA_ENCRYPTION_KEY:key,PRIVACY_EXPORT_KEY:key,AUTH_EMAIL_MODE:'local',HOST:'127.0.0.1',PORT:String(ports[name]),WEB_PORT:String(ports.web),DB_PATH:path.join(root,name+'.sqlite'),AUTH_URL:'http://127.0.0.1:'+ports.auth,RELATIONSHIP_URL:'http://127.0.0.1:'+ports.relationships,PROFILE_URL:'http://127.0.0.1:'+ports.profiles,GATEWAY_URL:'http://127.0.0.1:'+ports.gateway}});children.push(c);let error='';c.stderr.on('data',v=>error+=v);for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+ports[name]+(name==='web'?'/':'/health'))).ok)return c;}catch{}if(c.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Service did not start');}
 const authProcess=await start('auth');let relationships=await start('relationships');await start('profiles');await start('gateway');await start('web');
 const open=name=>{const db=new DatabaseSync(path.join(root,name+'.sqlite'));dbs.push(db);return db;},db=open('relationships'),auth=open('auth');
 const woman=fixtureToken(root,secret,{sub:'live-woman',gender:'woman',verified:true}),man=fixtureToken(root,secret,{sub:'live-man',gender:'man',verified:true}),stranger=fixtureToken(root,secret,{sub:'live-stranger',gender:'man',verified:true}),unverified=fixtureToken(root,secret,{sub:'live-unverified',gender:'woman',verified:false});
 db.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES('live-thread','live-woman','live-man','accepted'),('pending-thread','live-woman','live-stranger','pending')").run();
 async function call(route,token=woman,body,method=body?'POST':'GET'){const response=await fetch(url+'/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:response.status,data:await response.json()};}
 async function events(token=woman,query=''){
  const controller=new AbortController(),response=await fetch(url+'/api/relationships/events'+query,{headers:token?{Authorization:'Bearer '+token}:{},signal:controller.signal});
  if(!response.ok){const data=await response.json();return{status:response.status,data};}
  assert.ok(response.headers.get('content-type').startsWith('text/event-stream'));assert.equal(response.headers.get('cache-control'),'no-store, private');
  const reader=response.body.getReader(),decoder=new TextDecoder(),frames=[];let buffer='',ended=false;
  const finished=(async()=>{try{while(true){const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let end;while((end=buffer.indexOf('\n\n'))!==-1){frames.push(buffer.slice(0,end));buffer=buffer.slice(end+2);}}}catch{}finally{ended=true;}})();
  const s={status:200,frames,finished,close:()=>controller.abort(),clear:()=>{frames.length=0;},async next(type='sync',timeout=2500){const end=Date.now()+timeout;while(Date.now()<end){const index=frames.findIndex(f=>f.startsWith('event: '+type+'\n'));if(index>=0)return frames.splice(index,1)[0];if(ended)throw Error('Stream ended before '+type);await new Promise(r=>setTimeout(r,10));}throw Error('Live event timed out');},async ended(timeout=12000){await Promise.race([finished,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Live stream did not close')),timeout);timer.unref();})]);}};
  streams.push(s);await s.next('ready');return s;
 }
 const set=(token,extra={})=>call('relationships/live-settings',token,{presence:true,typing:true,readReceipts:true,version:0,...extra},'PUT');
 return{root,secret,url,ports,db,auth,woman,man,stranger,unverified,call,events,set,authProcess,async restart(){const exit=new Promise(r=>relationships.once('exit',r));relationships.kill();await exit;relationships=await start('relationships');}};
}

test('live events cross both proxies without content or tokens; strangers and invalid sessions cannot subscribe to private data',{timeout:45000},async t=>{
 const s=await system(t,20700);assert.equal((await s.events(null)).status,401);assert.equal((await s.events('invalid')).status,401);assert.equal((await s.events(fixtureToken(s.root,s.secret,{sub:'worker',scope:'privacy-worker'}))).status,403);assert.equal((await s.events(s.woman,'?token=not-accepted')).status,400);
 const privacy=fixtureToken(s.root,s.secret,{sub:'privacy-live-fixture',verified:true}),privacySid=JSON.parse(Buffer.from(privacy.split('.')[0],'base64url')).sid;s.auth.prepare("UPDATE sessions SET access_kind='privacy' WHERE token_hash=?").run(createHash('sha256').update(privacySid).digest('hex'));assert.equal((await s.events(privacy)).status,401);assert.equal((await s.call('relationships/live-settings',privacy)).status,401);
 const w=await s.events(s.woman),m=await s.events(s.man),other=await s.events(s.stranger);w.clear();m.clear();other.clear();
 assert.equal((await s.call('relationships/connections/live-thread/messages',s.man,{text:'Not allowed to begin',clientId:'live-first-man'})).status,403);
 const sent=await s.call('relationships/connections/live-thread/messages',s.woman,{text:'PRIVATE REALTIME TEST BODY',clientId:'live-first-woman'});assert.equal(sent.status,200);assert.equal(await m.next(),'event: sync\ndata: {}');assert.ok(!JSON.stringify(m.frames).includes('PRIVATE REALTIME TEST BODY'));assert.equal(other.frames.length,0);
 const history=await s.call('relationships/connections/live-thread/history',s.man);assert.equal(history.data.messages[0].body,'PRIVATE REALTIME TEST BODY');assert.equal((await s.call('relationships/connections/live-thread/history',s.stranger)).status,404);
 w.clear();assert.equal((await s.call('relationships/connections/live-thread/read',s.man,{through:sent.data.sequence})).data.changed,true);await w.next();w.clear();assert.equal((await s.call('relationships/connections/live-thread/read',s.man,{through:sent.data.sequence})).data.changed,false);assert.equal(w.frames.length,0,'Read acknowledgements cannot create a sync loop');
});

test('presence, typing and read receipts need mutual opt-in and current consent; woman alone can type before her first message',{timeout:45000},async t=>{
 const s=await system(t,20710),w=await s.events(s.woman),m=await s.events(s.man);const path='relationships/connections/live-thread/';
 const defaults=(await s.call('relationships/live-settings')).data;assert.deepEqual(defaults,{presence:false,typing:false,readReceipts:false,version:0});assert.equal((await s.call(path+'live')).data.online,false);await s.set(s.woman);assert.equal((await s.call(path+'live')).data.online,false);await s.set(s.man);assert.equal((await s.call(path+'live')).data.online,true);
 assert.equal((await s.set(s.woman)).status,409);assert.equal((await s.call('relationships/live-settings',s.woman,{...defaults,presence:'yes'},'PUT')).status,400);assert.equal((await s.call(path+'live',s.stranger)).status,404);assert.equal((await s.call('relationships/connections/pending-thread/live',s.stranger)).status,403);assert.equal((await s.call(path+'typing',s.man,{active:true})).status,403);
 assert.equal((await s.call(path+'typing',s.woman,{active:true,draft:'NEVER ACCEPT A DRAFT'})).status,400);assert.equal((await s.call(path+'typing',s.woman,{active:true})).data.status,'typing');assert.equal((await s.call(path+'live',s.man)).data.typing,true);assert.equal((await s.call(path+'typing',s.woman,{active:true})).data.status,'throttled');await s.call(path+'typing',s.woman,{active:false});assert.equal((await s.call(path+'live',s.man)).data.typing,false);
 const sent=await s.call(path+'messages',s.woman,{text:'Hello with consent',clientId:'live-opt-in-first'});await s.call(path+'read',s.man,{through:sent.data.sequence});assert.equal((await s.call(path+'live',s.woman)).data.peerReadThrough,sent.data.sequence);
 await s.set(s.man,{presence:false,typing:false,readReceipts:false,version:1});const hidden=(await s.call(path+'live')).data;assert.equal(hidden.online,false);assert.equal(hidden.typing,false);assert.equal(hidden.typingExpiresIn,0);assert.equal(hidden.peerReadThrough,null);const exported=await privateExport(s.db,'relationships','live-man');assert.ok(JSON.stringify(exported).includes('liveMessagingPreferences'));assert.ok(!JSON.stringify(exported).includes('NEVER ACCEPT A DRAFT'));
 m.close();await m.finished;w.close();
});

test('live stream limits, disconnect cleanup and process restart preserve history and privacy settings',{timeout:45000},async t=>{
 const s=await system(t,20720),a=await s.events(),b=await s.events(),c=await s.events();assert.equal((await s.events()).status,429);a.close();await a.finished;await new Promise(r=>setTimeout(r,80));const replacement=await s.events();assert.equal(replacement.status,200);await s.set(s.woman);await s.call('relationships/connections/live-thread/messages',s.woman,{text:'Durable reconnect history',clientId:'live-restart-first'});b.close();c.close();replacement.close();await s.restart();const live=await s.events();assert.equal((await s.call('relationships/live-settings')).data.presence,true);assert.equal((await s.call('relationships/connections/live-thread/history')).data.messages[0].body,'Durable reconnect history');live.close();
});

test('blocking, pausing and expired identity stop live signals; session revocation closes an open stream',{timeout:45000},async t=>{
 const s=await system(t,20730),w=await s.events(s.woman),m=await s.events(s.man),stranger=await s.events(s.stranger);await s.set(s.woman);await s.set(s.man);await s.call('relationships/connections/live-thread/messages',s.woman,{text:'Before the pause',clientId:'live-safety-first'});
 assert.equal((await s.call('relationships/connections/live-thread/progression',s.woman,{version:0,action:'pause'})).status,200);assert.equal((await s.call('relationships/connections/live-thread/live',s.man)).status,403);assert.equal((await s.call('relationships/connections/live-thread/typing',s.man,{active:true})).status,403);await s.call('relationships/connections/live-thread/progression',s.woman,{version:1,action:'resume'});
 s.auth.prepare('UPDATE identity_attestations SET valid_until=1 WHERE account=?').run('live-man');assert.equal((await s.call('relationships/connections/live-thread/live',s.woman)).status,403);s.auth.prepare('UPDATE identity_attestations SET valid_until=? WHERE account=?').run(Date.now()+86400000,'live-man');
 w.clear();m.clear();stranger.clear();await s.call('relationships/connections/live-thread/block',s.man,{});
 for(const client of [w,m])assert.equal(await client.next('closed-thread'),'event: closed-thread\ndata: {"id":"live-thread"}');
 await w.next();assert.ok(!stranger.frames.some(frame=>frame.includes('live-thread')));
 assert.equal((await s.call('relationships/connections/live-thread/live',s.woman)).status,403);assert.equal((await s.call('relationships/connections/live-thread/history',s.woman)).status,403);
 s.auth.prepare('UPDATE sessions SET revoked_at=? WHERE account=?').run(new Date().toISOString(),'live-woman');await w.ended();assert.equal((await s.events(s.woman)).status,401);m.close();
});

test('auth outage closes existing streams and rejects new live activity',{timeout:45000},async t=>{
 const s=await system(t,20740),w=await s.events();const exited=new Promise(r=>s.authProcess.once('exit',r));s.authProcess.kill();await exited;assert.equal((await s.events()).status,503);assert.equal((await s.call('relationships/connections/live-thread/typing',s.woman,{active:true})).status,503);await w.ended(13000);
});
