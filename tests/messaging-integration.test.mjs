import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
test('private conversation pages, retries, unread markers and safety exclusions survive restart',{timeout:30000},async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'solace-messaging-')),secret=randomBytes(48).toString('hex'),children=[],ports={auth:19401,relationships:19402,profiles:19403,gateway:19400};let db;
 t.after(async()=>{db?.close();const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);await rm(dir,{recursive:true,force:true});});
 async function start(name){const c=spawn(process.execPath,[`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TOKEN_SECRET:secret,HOST:'127.0.0.1',PORT:String(ports[name]),DB_PATH:path.join(dir,name+'.sqlite'),AUTH_URL:'http://127.0.0.1:19401',RELATIONSHIP_URL:'http://127.0.0.1:19402',PROFILE_URL:'http://127.0.0.1:19403'}});children.push(c);let err='';c.stderr.on('data',v=>err+=v);for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/health`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(err);await new Promise(r=>setTimeout(r,30));}throw Error(err||'Not ready');}
 await start('auth');let relationships=await start('relationships');const profiles=await start('profiles');await start('gateway');
 const woman=fixtureToken(dir,secret,{sub:'woman',gender:'woman',verified:true}),man=fixtureToken(dir,secret,{sub:'man',gender:'man',verified:true}),stranger=fixtureToken(dir,secret,{sub:'stranger',gender:'man',verified:true});
 async function call(route,token=woman,body,method=body?'POST':'GET'){const r=await fetch('http://127.0.0.1:19400/api/'+route,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body?JSON.stringify(body):undefined});return{status:r.status,data:await r.json()};}
 await call('profiles/me',woman,{name:'Woman fixture',bio:'A fictional test profile.'},'PUT');await call('profiles/me',man,{name:'Man fixture',bio:'A fictional test profile.'},'PUT');
 db=new DatabaseSync(path.join(dir,'relationships.sqlite'));db.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES('thread-a','woman','man','accepted'),('thread-b','woman','stranger','accepted'),('pending','stranger','man','pending')").run();
 assert.equal((await call('relationships/connections/thread-a/history',stranger)).status,404);assert.equal((await call('relationships/connections/pending/history',man)).status,403);
 assert.equal((await call('relationships/connections/thread-a/messages',man,{text:'Cannot start',clientId:'first-man-message'})).status,403);
 const first=await call('relationships/connections/thread-a/messages',woman,{text:'A thoughtful first hello',clientId:'first-woman-message'});assert.equal(first.status,200);
 const retryBody={text:'A genuine reply',clientId:'stable-man-reply'},replies=await Promise.all([call('relationships/connections/thread-a/messages',man,retryBody),call('relationships/connections/thread-a/messages',man,retryBody)]);assert.ok(replies.every(r=>r.status===200));assert.equal(replies[0].data.id,replies[1].data.id);assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n,2);
 assert.equal((await call('relationships/connections/thread-a/messages',man,{...retryBody,text:'Changed retry body'})).status,409);
 const lostResponse=(await call('relationships/connections/thread-a/history?after='+first.data.sequence,man)).data.messages[0];
 assert.equal(lostResponse.clientId,retryBody.clientId);assert.equal(lostResponse.id,replies[0].data.id);
 assert.equal((await call('relationships/connections/thread-a/history?after='+first.data.sequence,woman)).data.messages[0].clientId,undefined);
 let inbox=(await call('relationships/conversations')).data;assert.equal(inbox.account,'woman');assert.equal(inbox.items.find(t=>t.id==='thread-a').memberName,'Man fixture');assert.equal(inbox.items.find(t=>t.id==='thread-a').unread,1);assert.ok(inbox.items.find(t=>t.id==='thread-a').canSend);
 const notifications=(await call('relationships/notifications')).data.items;assert.equal(notifications.length,1);assert.equal(notifications[0].kind,'message');assert.ok(!JSON.stringify(notifications).includes('genuine reply'));
 // Identical timestamps do not reorder or omit messages; history is cursor based.
 for(let seq=3;seq<=122;seq++)db.prepare('INSERT INTO messages(id,connection_id,sender,body,created_at,sequence) VALUES(?,?,?,?,?,?)').run('seed-'+seq,'thread-a',seq%2?'woman':'man','Fixture message '+seq,'2026-01-01T00:00:00.000Z',seq);
 db.prepare("UPDATE message_counter SET value=122 WHERE name='global'").run();
 const last=await call('relationships/connections/thread-a/messages',woman,{text:'Latest message',clientId:'latest-woman-message'});assert.equal(last.data.sequence,123);
 const page1=(await call('relationships/connections/thread-a/history')).data;assert.equal(page1.messages.length,50);assert.equal(page1.messages[0].sequence,74);assert.equal(page1.messages.at(-1).sequence,123);
 const page2=(await call('relationships/connections/thread-a/history?before='+page1.nextBefore)).data,page3=(await call('relationships/connections/thread-a/history?before='+page2.nextBefore)).data;assert.equal(page3.nextBefore,null);assert.equal(new Set([...page3.messages,...page2.messages,...page1.messages].map(m=>m.id)).size,123);
 const catchup=(await call('relationships/connections/thread-a/history?after=1')).data;assert.equal(catchup.messages.length,50);assert.equal(catchup.hasMoreAfter,true);assert.equal(catchup.messages.at(-1).sequence,51);
 const incremental=(await call('relationships/connections/thread-a/history?after=100')).data;assert.equal(incremental.messages.length,23);assert.equal(incremental.messages[0].sequence,101);
 assert.equal((await call('relationships/connections/thread-a/history?after=0')).status,400);assert.equal((await call('relationships/connections/thread-a/history?before=10&after=1')).status,400);
 assert.equal((await call('relationships/connections/thread-a/read',woman,{through:123})).status,200);assert.equal((await call('relationships/conversations')).data.items.find(t=>t.id==='thread-a').unread,0);
 const arrived=await call('relationships/connections/thread-a/messages',man,{text:'A newer reply',clientId:'new-arrival-man'});assert.equal(arrived.data.sequence,124);await call('relationships/connections/thread-a/read',woman,{through:1});await call('relationships/connections/thread-a/read',woman,{through:123});assert.equal((await call('relationships/conversations')).data.items.find(t=>t.id==='thread-a').unread,1);
 const other=await call('relationships/connections/thread-b/messages',woman,{text:'Other thread',clientId:'other-thread-first'});assert.equal((await call('relationships/connections/thread-a/read',woman,{through:other.data.sequence})).status,400);assert.equal((await call('relationships/connections/thread-a/read',stranger,{through:123})).status,404);
 // A block hides previews, clears outstanding notices and prevents every history/write/read path.
 await call('relationships/connections/thread-a/block',man,{});inbox=(await call('relationships/conversations')).data;const closed=inbox.items.find(t=>t.id==='thread-a');assert.equal(closed.available,false);assert.equal(closed.lastMessage,null);assert.equal(closed.unread,0);
 for(const token of[woman,man]){assert.equal((await call('relationships/connections/thread-a/history',token)).status,403);assert.equal((await call('relationships/connections/thread-a/read',token,{through:123})).status,403);assert.equal((await call('relationships/connections/thread-a/messages',token,{text:'Latest message',clientId:'latest-woman-message'})).status,403);}
 assert.ok((await call('relationships/notifications')).data.items.filter(n=>n.kind==='message').every(n=>n.read_at));
 const exited=new Promise(r=>relationships.once('exit',r));relationships.kill();await exited;relationships=await start('relationships');assert.equal((await call('relationships/connections/thread-a/history')).status,403);assert.equal((await call('relationships/connections/thread-b/history')).data.messages[0].sequence,other.data.sequence);
 const profileExit=new Promise(r=>profiles.once('exit',r));profiles.kill();await profileExit;assert.equal((await call('relationships/conversations')).status,200);assert.equal((await call('relationships/connections/thread-b/history')).status,200);
});
