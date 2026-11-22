import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
process.env.TOKEN_SECRET='FICTIONAL-REALTIME-UNIT-KEY-'.repeat(3);
const {realtime}=await import('../services/realtime.mjs');
function fixture(t){
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE connections(id TEXT PRIMARY KEY,initiator TEXT,recipient TEXT,status TEXT,started INTEGER,paused INTEGER);CREATE TABLE conversation_reads(account TEXT,connection_id TEXT,last_seq INTEGER);INSERT INTO connections VALUES('unit-thread','woman','man','accepted',0,0)");
 const bodies=[],oldFetch=globalThis.fetch;let now=Date.now();globalThis.fetch=async(_,options)=>new Response(JSON.stringify(JSON.parse(options.body).ids.map(id=>({id,verified:true}))));
 const contact=(id,account)=>{const c=db.prepare('SELECT * FROM connections WHERE id=?').get(id);if(!c||![c.initiator,c.recipient].includes(account))throw Object.assign(Error('Not found'),{status:404});return c;};
 const live=realtime(db,{contact,ensureOpen:()=>{},transaction:fn=>fn(),clock:()=>now,validate:async req=>req.testActor});
 const actor=sub=>({sub,verified:true,exp:Math.floor(Date.now()/1000)+900});
 async function route(path,sub='woman',body,method=body?'POST':'GET',claims={}){const a={...actor(sub),...claims},req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);req.method=method;req.headers={};req.testActor=a;const r=await live.route(req,new URL('http://unit'+path),a);if(r?.body)bodies.push(r.body);return r;}
 t.after(()=>{live.dispose();bodies.forEach(b=>b.destroy());globalThis.fetch=oldFetch;db.close();});return{db,live,route,bodies,advance:ms=>{now+=ms;}};
}

test('typing is ephemeral and expires; hidden preferences expose no residual typing duration',async t=>{
 const s=fixture(t);(await s.route('/events')).body.resume();(await s.route('/events','man')).body.resume();const settings={presence:true,typing:true,readReceipts:true,version:0};await s.route('/live-settings','woman',settings,'PUT');await s.route('/live-settings','man',settings,'PUT');await s.route('/connections/unit-thread/typing','woman',{active:true});
 assert.equal((await s.route('/connections/unit-thread/live','man')).typing,true);s.advance(8100);assert.equal((await s.route('/connections/unit-thread/live','man')).typing,false);
 await s.route('/connections/unit-thread/typing','woman',{active:true});await s.route('/live-settings','man',{...settings,typing:false,version:1},'PUT');const hidden=await s.route('/connections/unit-thread/live','man');assert.equal(hidden.typing,false);assert.equal(hidden.typingExpiresIn,0);s.advance(8000);assert.equal((await s.route('/connections/unit-thread/live','man')).online,false,'Stale stream validation is not online presence');
});

test('slow event consumers coalesce hints within a bounded stream buffer',async t=>{
 const s=fixture(t),stream=await s.route('/events');for(let i=0;i<10000;i++)s.live.notifyThread('unit-thread');assert.ok(stream.body.readableLength<=1150,stream.body.readableLength);const chunks=[];stream.body.on('data',chunk=>chunks.push(chunk));s.live.stopAccount('woman');assert.ok(!Buffer.concat(chunks).toString().includes('unit-thread'));
});

test('global stream capacity is bounded and releases immediately after cleanup',async t=>{
 const s=fixture(t);for(let i=0;i<128;i++)await s.route('/events','capacity-'+i);await assert.rejects(s.route('/events','capacity-overflow'),e=>e.status===429);s.live.stopAccount('capacity-0');assert.equal((await s.route('/events','capacity-replacement')).status,200);for(let i=1;i<128;i++)s.live.stopAccount('capacity-'+i);s.live.stopAccount('capacity-replacement');
});

test('a live stream ends at its token deadline even without a new HTTP request',async t=>{
 const s=fixture(t),r=await s.route('/events','woman',undefined,'GET',{exp:Math.floor(Date.now()/1000)+1});r.body.resume();await Promise.race([new Promise(resolve=>r.body.once('end',resolve)),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Deadline exceeded')),1500);timer.unref();})]);assert.equal(r.body.readableEnded,true);
});
