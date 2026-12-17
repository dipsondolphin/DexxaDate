import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';

process.env.TOKEN_SECRET=randomBytes(48).toString('hex');
process.env.CORE_FINANCIAL_MODE='platform';
const {sign,verify}=await import('../services/runtime.mjs');
const {referralCutover}=await import('../services/referral-cutover.mjs');

test('membership routes use the platform tier and decline a second checkout, including during an outage',async t=>{
 const account=randomUUID(),calls=[];
 let unavailable=false;
 const backend=createServer((req,res)=>{
  const grant=verify(req.headers.authorization.slice(7));
  calls.push([req.url,grant.scope,grant.account]);
  const status=req.url.endsWith('/status');
  res.writeHead(unavailable?503:200,{'Content-Type':'application/json'});
  res.end(JSON.stringify(status?{active:true}:{plan:'gold',legacy:false,paidThrough:new Date(Date.now()+86400000).toISOString()}));
 });
 backend.listen(0,'127.0.0.1');await once(backend,'listening');
 const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
 const port=probe.address().port;await new Promise(ok=>probe.close(ok));
 const child=spawn(process.execPath,['services/membership.mjs'],{stdio:['ignore','ignore','pipe'],env:{...process.env,DB_PATH:':memory:',PORT:String(port),PLATFORM_API_URL:'http://127.0.0.1:'+backend.address().port}});
 let error='';child.stderr.on('data',data=>error+=data);
 t.after(async()=>{if(child.exitCode===null){const done=once(child,'exit');child.kill();await done;}await new Promise(ok=>backend.close(ok));});
 const origin='http://127.0.0.1:'+port;
 for(let index=0;;index++){
  if(child.exitCode!==null||index>120)throw Error(error||'Membership did not start');
  try{if((await fetch(origin+'/health')).ok)break;}catch{}
  await new Promise(ok=>setTimeout(ok,25));
 }
 const request=(path,body)=>fetch(origin+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+sign({sub:'gateway',scope:'gateway',account}),'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
 const plan=await request('/internal/entitlements');assert.equal(plan.status,200);assert.equal((await plan.json()).id,'gold');
 assert.deepEqual(calls.at(-1),['/internal/financial-cutover/membership','cutover-membership',account]);
 assert.equal((await request('/checkout-intents',{})).status,503);
 unavailable=true;assert.equal((await request('/internal/entitlements')).status,503);
});

test('referral qualification and staff holds leave durable deliveries, and outages never return a SQLite balance',async t=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 db.exec('CREATE TABLE credit_ledger(id TEXT,account TEXT,invited TEXT,amount INTEGER,created_at TEXT,reversal_of TEXT); CREATE TABLE referral_reviews(invited TEXT PRIMARY KEY,status TEXT)');
 let offline=true;
 const upstream=createServer(async(req,res)=>{
  const grant=verify(req.headers.authorization.slice(7)),chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks).toString());
  sent.push({route:req.url,scope:grant.scope,body});
  res.writeHead(offline?503:200,{'Content-Type':'application/json'});
  res.end(JSON.stringify(req.url.endsWith('apply')?{saved:true}:{balance:100,items:[],nextCursor:null}));
 });
 upstream.listen(0,'127.0.0.1');await once(upstream,'listening');process.env.PLATFORM_API_URL='http://127.0.0.1:'+upstream.address().port;
 t.after(async()=>{db.close();await new Promise(ok=>upstream.close(ok));});
 const credits=referralCutover(db),member=randomUUID(),invited=randomUUID(),award=randomUUID();
 db.prepare('INSERT INTO credit_ledger VALUES(?,?,?,?,?,NULL)').run(award,member,invited,100,new Date().toISOString());
 db.prepare('INSERT INTO referral_reviews VALUES(?,?)').run(invited,'held');
 await assert.rejects(credits.points(member,undefined,20),e=>e.status===503);
 assert.equal(db.prepare('SELECT count(*) AS n FROM referral_point_outbox').get().n,2);
 offline=false;
 assert.equal((await credits.points(member,undefined,20)).balance,100);
 assert.equal(db.prepare('SELECT count(*) AS n FROM referral_point_outbox').get().n,0);
 const delivered=sent.filter(x=>x.scope==='cutover-points-write').slice(-2);
 assert.deepEqual(delivered.map(x=>x.body.held),[false,true]);
 assert(delivered.every(x=>x.body.award.sourceId===award&&!Object.values(x.body).includes(invited)));
});
