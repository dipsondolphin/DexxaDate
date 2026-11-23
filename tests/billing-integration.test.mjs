import {test} from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp,rm} from 'node:fs/promises';import path from 'node:path';import {tmpdir} from 'node:os';import {randomBytes,randomUUID} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';import http from 'node:http';
import {fixtureToken} from './identity-fixture.mjs';import {billingFixture} from './billing-fixture.mjs';import {privateExport} from '../services/privacy-export.mjs';import {hotp} from '../services/mfa-crypto.mjs';
import {paymentRecordText} from '../shared/payment-record.mjs';
async function system(t,mode,base){
 const dir=await mkdtemp(path.join(tmpdir(),'solace-billing-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],stores=[],ports=Object.fromEntries(['gateway','auth','relationships','profiles','referrals','membership','global','hospitality','web','provider'].map((n,i)=>[n,base+i])),fake=await billingFixture({port:ports.provider,mode});
 const fx=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');const u=new URL(req.url,'http://fixture');res.end(JSON.stringify(u.pathname==='/health'?{status:'ok'}:{base:'USD',currency:u.searchParams.get('currency'),rate:1500,date:new Date().toISOString().slice(0,10),source:'https://fictional-fx.example',stale:false}));});await new Promise(r=>fx.listen(ports.global,'127.0.0.1',r));
 t.after(async()=>{stores.forEach(d=>d.close());const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);await Promise.all([new Promise(r=>fake.server.close(r)),new Promise(r=>fx.close(r))]);assert.ok(path.resolve(dir).startsWith(path.resolve(tmpdir())+path.sep+'solace-billing-'));await rm(dir,{recursive:true,force:true});});
 const env={...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,MEDIA_ENCRYPTION_KEY:key,PRIVACY_EXPORT_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:'+ports.web,HOST:'127.0.0.1',GATEWAY_URL:'http://127.0.0.1:'+ports.gateway,...Object.fromEntries(Object.entries(ports).filter(([n])=>!['gateway','web','provider'].includes(n)).map(([n,p])=>[(n==='relationships'?'RELATIONSHIP':n==='profiles'?'PROFILE':n==='referrals'?'REFERRAL':n.toUpperCase())+'_URL','http://127.0.0.1:'+p]))};
 async function start(name){const c=spawn(process.execPath,[...(name==='membership'?['--import','./tests/billing-http-fixture.mjs']:[]),name==='web'?'server.mjs':`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...env,PORT:String(ports[name]),WEB_PORT:String(ports.web),DB_PATH:path.join(dir,name+'.sqlite'),...(name==='membership'?{BILLING_MODE:mode,BILLING_LIVE_ENABLED:'true',BILLING_PRICES_APPROVED:'true',BILLING_USD_ENABLED:'true',BILLING_STRIPE_RECURRING_ENABLED:'true',BILLING_COUNTRIES:'NG,US,GB',BILLING_PUBLIC_URL:'https://solace.example',BILLING_ENCRYPTION_KEY:key,SOLACE_BILLING_HTTP_FIXTURE:'http://127.0.0.1:'+ports.provider,...fake.keys}:{})}});children.push(c);let error='';c.stderr.on('data',v=>error+=v);for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+ports[name]+(name==='web'?'/':'/health'))).ok)return c;}catch{}if(c.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Startup failed');}
 for(const name of ['auth','relationships','profiles','referrals','membership','hospitality','gateway','web'])await start(name);
 const open=n=>{const d=new DatabaseSync(path.join(dir,n+'.sqlite'));stores.push(d);return d;},db=open('membership'),auth=open('auth'),rel=open('relationships'),url='http://127.0.0.1:'+ports.web;
 async function call(route,token,body,method=body?'POST':'GET'){const r=await fetch(url+'/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:r.status,data:await r.json()};}
 const password='Fictional-billing-QA-2026!';async function member(email){const r=await call('auth/register',null,{email,password,age:30,gender:'woman'});assert.equal(r.status,200);return{email,id:JSON.parse(Buffer.from(r.data.token.split('.')[0],'base64url')).sub,token:r.data.token};}
 async function quote(u,provider,cycle='monthly'){const r=await call('membership/checkout-intents',u.token,{provider,plan:'plus',cycle,country:'NG',currency:'USD',amount:1});assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
 async function begin(u,q,extra={}){const cap=(await call('membership/billing',u.token)).data;return call('membership/billing/orders',u.token,{quoteId:q.id,clientId:randomUUID(),billingMode:'prepaid',consent:true,noticeVersion:cap.noticeVersion,password,...extra});}
 const tick=()=>fetch('http://127.0.0.1:'+ports.membership+'/internal/billing/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+fixtureToken(dir,secret,{sub:'billing-worker',scope:'billing-worker'})},body:'{}'}).then(r=>r.json());
 const drain=async(limit=12)=>{let last;for(let i=0;i<limit;i++){last=await tick();if(!last.processed)break;}return last;};
 return{dir,secret,key,ports,url,db,auth,rel,fake,call,member,quote,begin,tick,drain,password,start};
}
test('all approved billing providers require confirmed USD payment and bind immutable prices, owner, receipts and idempotency',{timeout:90000},async t=>{
 const s=await system(t,'live',20500);
 for(const provider of ['stripe','paystack','flutterwave']){
  const u=await s.member(provider+'-payer@example.test'),other=await s.member(provider+'-other@example.test'),q=await s.quote(u,provider);assert.equal(q.amount,999);assert.equal(q.checkoutAvailable,true);
  s.db.prepare('UPDATE checkout_intents SET expires_at=NULL WHERE id=?').run(q.id);assert.equal((await s.begin(u,q)).status,409,'Legacy quotes without expiry fail closed');s.db.prepare('UPDATE checkout_intents SET expires_at=? WHERE id=?').run(q.expiresAt,q.id);assert.equal((await s.begin(u,q,{consent:false})).status,400);assert.equal((await s.begin(other,q)).status,404);assert.equal((await s.begin(u,q,{password:'Wrong-password-2026!'})).status,403);
  const client=randomUUID(),r=await s.begin(u,q,{clientId:client,amount:1,paid:true});assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.amount,999);assert.equal((await s.begin(u,q,{clientId:client})).data.duplicate,true);assert.equal((await s.begin(u,q)).status,409);
  assert.equal((await s.tick()).status,'awaiting_payment');const id=r.data.id;assert.equal((await s.call(`membership/billing/orders/${id}/continue`,other.token,{})).status,404);assert.equal((await s.call(`membership/billing/orders/${id}/continue`,u.token,{})).status,200);assert.equal((await s.call('membership/me',u.token)).data.plan,'free');
  const encrypted=s.db.prepare('SELECT launch_envelope FROM billing_orders WHERE id=?').get(id).launch_envelope;assert.ok(!Buffer.from(encrypted).toString().includes('https://'));
  const paid=s.fake.paid(provider,id),type=provider==='stripe'?'checkout.session.completed':provider==='paystack'?'charge.success':'charge.completed';const e=await s.fake.event(s.url,provider,type,paid);assert.equal(e.status,200);assert.equal((await s.fake.event(s.url,provider,type,paid,{eventId:e.eventId})).data.duplicate,true);
  await s.drain();const membership=(await s.call('membership/me',u.token)).data;assert.equal(membership.plan,'plus');assert.equal(s.db.prepare('SELECT count(*) AS n FROM billing_periods WHERE account=?').get(u.id).n,1);const end=s.db.prepare('SELECT ends_at FROM billing_periods WHERE account=?').get(u.id).ends_at;assert.equal(Date.parse(membership.paidThrough),end);
  assert.equal((await s.begin(u,q)).status,409,'A paid quote cannot open another checkout under a new request ID');
  assert.equal((await s.begin(u,q,{clientId:client})).data.id,id,'An identical retry returns the existing checkout');
  await s.call(`membership/billing/orders/${id}/refresh`,u.token,{});await s.drain();assert.equal(s.db.prepare('SELECT ends_at FROM billing_periods WHERE account=?').get(u.id).ends_at,end,'Repeated confirmations never add paid time');
  const exported=JSON.stringify(privateExport(s.db,'membership',u.id));assert.ok(exported.includes('billingReceipts'));assert.ok(!exported.includes(u.email));assert.ok(!exported.includes('launch_envelope'));assert.ok(!exported.includes('sk_live_'));
 }
});
test('Stripe subscriptions reconcile paid invoice periods, failed renewals, replay, cancellation and restricted-account privacy access',{timeout:90000},async t=>{
 const s=await system(t,'live',20510),u=await s.member('recurring-payer@example.test'),q=await s.quote(u,'stripe'),r=await s.begin(u,q,{billingMode:'recurring'});assert.equal(r.status,200);await s.tick();
 const checkout=s.fake.paid('stripe',r.data.id,{start:Math.floor(Date.now()/1000)-23*86400,end:Math.floor(Date.now()/1000)+7*86400});await s.fake.event(s.url,'stripe','checkout.session.completed',checkout);await s.drain();assert.equal((await s.call('membership/me',u.token)).data.plan,'plus');
 let sub=s.db.prepare('SELECT * FROM billing_subscriptions WHERE account=?').get(u.id),remote=s.fake.subscriptions.get(sub.provider_ref),first=s.fake.invoices.get(checkout.invoice),firstEnd=first.lines.data[0].period.end;
 const unpaid=s.fake.invoiceFor(checkout,remote,{start:firstEnd,end:firstEnd+30*86400,paid:false});await s.fake.event(s.url,'stripe','invoice.payment_failed',unpaid);await s.drain();assert.equal(s.db.prepare('SELECT max(ends_at) AS e FROM billing_periods WHERE account=?').get(u.id).e,firstEnd*1000);
 unpaid.status='paid';unpaid.amount_paid=q.amount;await s.fake.event(s.url,'stripe','invoice.paid',unpaid);await s.drain();assert.equal(s.db.prepare('SELECT count(*) AS n FROM billing_periods WHERE account=?').get(u.id).n,2);assert.equal((await s.call('membership/me',u.token)).data.plan,'plus');
 sub=s.db.prepare('SELECT * FROM billing_subscriptions WHERE account=?').get(u.id);assert.equal((await s.call(`membership/billing/subscriptions/${sub.id}/cancel`,u.token,{password:s.password,version:sub.version+1})).status,409);assert.equal((await s.call(`membership/billing/subscriptions/${sub.id}/cancel`,u.token,{password:s.password,version:sub.version})).status,200);await s.drain();assert.equal(remote.cancel_at_period_end,true);assert.equal((await s.call('membership/me',u.token)).data.plan,'plus','Canceling renewal preserves already-paid access');
 // A restricted member can still read billing through a live-validated privacy-only session.
 s.auth.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').run(u.id);s.auth.prepare('UPDATE sessions SET revoked_at=? WHERE account=?').run(new Date().toISOString(),u.id);const restriction=randomUUID();s.auth.prepare("INSERT INTO moderation_cases(id,account,report_id,action,reason_code,member_reason,staff_note,created_by,created_role,created_at,client_id,request_hash) VALUES(?,?,?,'suspend','other','Fictional restricted billing fixture','Fictional only','fixture','system',?,?,?)").run(restriction,u.id,'fixture-report',new Date().toISOString(),restriction,'hash');
 const portal=await s.call('auth/moderation/access',null,{email:u.email,password:s.password});assert.equal(portal.status,200);const privacyToken=portal.data.privacySession.token;assert.equal((await s.call('membership/billing',privacyToken)).status,401);const privacy=await s.call('auth/privacy/billing',privacyToken);assert.equal(privacy.status,200);assert.equal(privacy.data.subscriptions[0].id,sub.id);assert.equal((await s.call(`auth/privacy/billing/${sub.id}/cancel`,privacyToken,{password:s.password,version:privacy.data.subscriptions[0].version})).status,200);
});
test('billing sandbox success stays Free; tampered amount and provider outages do not grant access',{timeout:90000},async t=>{
 const s=await system(t,'test',20520);
 for(const [provider,eventType] of Object.entries({stripe:'checkout.session.completed',paystack:'charge.success',flutterwave:'charge.completed'})){
  const member=await s.member(provider+'-sandbox@example.test');
  const quote=await s.quote(member,provider);
  const order=await s.begin(member,quote);
  assert.equal(order.status,200);
  await s.tick();
  const payment=s.fake.paid(provider,order.data.id);
  const first=await s.fake.event(s.url,provider,eventType,payment);
  assert.equal(first.status,200);
  await s.drain();
  const replay=await s.fake.event(s.url,provider,eventType,payment,{eventId:first.eventId});
  assert.equal(replay.status,200);
  assert.equal(replay.data.duplicate,true);
  await s.drain();
  assert.equal((await s.call('membership/me',member.token)).data.plan,'free');
  assert.equal(s.db.prepare('SELECT status FROM billing_orders WHERE id=?').get(order.data.id).status,'test_paid');
  const periods=s.db.prepare('SELECT mode FROM billing_periods WHERE order_id=?').all(order.data.id);
  assert.deepEqual(periods.map(period=>period.mode),['test']);
 }
 const v=await s.member('mismatch-payer@example.test'),quote=await s.quote(v,'stripe'),next=await s.begin(v,quote);s.fake.down(true);assert.equal((await s.tick()).status,'retry');assert.equal((await s.call('membership/me',v.token)).data.plan,'free');s.fake.down(false);s.db.prepare('UPDATE billing_jobs SET next_attempt=0 WHERE order_id=?').run(next.data.id);await s.tick();const wrong=s.fake.paid('stripe',next.data.id);wrong.amount_total=1;await s.fake.event(s.url,'stripe','checkout.session.completed',wrong);await s.drain();assert.equal((await s.call('membership/me',v.token)).data.plan,'free');assert.equal(s.db.prepare('SELECT status FROM billing_orders WHERE id=?').get(next.data.id).status,'needs_review');
 assert.equal((await s.call('membership/billing/staff',v.token)).status,403);
});

test('deletion stops recurring billing before erasure and retains only separated financial records',{timeout:90000},async t=>{
 const s=await system(t,'live',20530),u=await s.member('erase-billing@example.test'),q=await s.quote(u,'stripe'),r=await s.begin(u,q,{billingMode:'recurring'});await s.tick();
 const checkout=s.fake.paid('stripe',r.data.id);await s.fake.event(s.url,'stripe','checkout.session.completed',checkout);await s.drain();
 const sub=s.db.prepare('SELECT * FROM billing_subscriptions WHERE account=?').get(u.id),remote=s.fake.subscriptions.get(sub.provider_ref);assert.equal(remote.status,'active');
 const request=await s.call('auth/privacy/deletion',u.token,{password:s.password,confirmation:'REQUEST ACCOUNT DELETION'});assert.equal(request.status,200);assert.equal(request.data.billingStopStatus,'queued');assert.equal((await s.call('membership/billing',u.token)).status,401);
 await s.drain();assert.equal(remote.status,'canceled','The deletion request stops future recurring charges before staff review');
 const admin=await s.member('billing-erasure-reviewer@example.test'),setup=(await s.call('auth/mfa/setup',admin.token,{password:s.password})).data;admin.token=fixtureToken(s.dir,s.secret,{sub:admin.id,mfa:true});s.rel.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(admin.id,'global_admin',new Date().toISOString());
 const route='auth/privacy/staff/requests/'+request.data.id,view=(await s.call(route,admin.token)).data;
 assert.equal((await s.call(route,admin.token,{action:'approve',version:view.version,password:s.password,code:hotp(setup.secret,Math.floor(Date.now()/30000)),note:'Reviewed fictional billing and deletion records.',confirmation:'APPROVE PERMANENT ERASURE'})).status,200);
 const erase=()=>fetch('http://127.0.0.1:'+s.ports.auth+'/internal/privacy/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+fixtureToken(s.dir,s.secret,{sub:'erasure-worker',scope:'privacy-worker'})},body:'{}'}).then(r=>r.json());
 let result;for(let i=0;i<20;i++){s.auth.prepare('UPDATE privacy_erasure_jobs SET next_attempt=0').run();result=await erase();await s.drain();if(result.status==='completed')break;}
 assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(s.auth.prepare('SELECT 1 FROM accounts WHERE id=?').get(u.id),undefined);
 const retained=s.db.prepare('SELECT * FROM billing_orders WHERE id=?').get(r.data.id);assert.ok(retained.account.startsWith('erased-'));assert.equal(retained.launch_envelope,null);assert.equal(retained.provider_customer,'');assert.equal(retained.quote_id,'');assert.equal(s.db.prepare('SELECT count(*) n FROM billing_periods WHERE order_id=?').get(r.data.id).n,1);
 assert.equal(s.db.prepare('SELECT count(*) n FROM memberships WHERE account=?').get(u.id).n,0);assert.equal(s.db.prepare('SELECT count(*) n FROM billing_jobs WHERE account=?').get(u.id).n,0);assert.throws(()=>s.db.prepare('INSERT INTO memberships VALUES(?,?,?,?)').run(u.id,'plus','active',new Date(Date.now()+86400000).toISOString()),/erased_account_write_denied/);
});

test('missing Flutterwave webhooks recover by reference; financial review removes paid benefits without changing safety access',{timeout:90000},async t=>{
 const s=await system(t,'live',20540),u=await s.member('missing-webhook@example.test'),q=await s.quote(u,'flutterwave'),r=await s.begin(u,q);await s.tick();const paid=s.fake.paid('flutterwave',r.data.id);
 await s.call(`membership/billing/orders/${r.data.id}/refresh`,u.token,{});await s.drain();assert.equal((await s.call('membership/me',u.token)).data.plan,'plus');
 await s.fake.event(s.url,'flutterwave','chargeback.created',{id:999,transaction_id:paid.id});assert.equal((await s.call('membership/me',u.token)).data.plan,'free');assert.equal((await s.call('auth/privacy',u.token)).status,200);assert.equal(s.db.prepare('SELECT risk_state FROM billing_orders WHERE id=?').get(r.data.id).risk_state,'financial_review');
 await s.call(`membership/billing/orders/${r.data.id}/refresh`,u.token,{});await s.drain();assert.equal((await s.call('membership/me',u.token)).data.plan,'free','A replay cannot clear a financial review');
});


test('billing retries require current staff role and fresh MFA; expired worker leases recover without duplicate checkouts',{timeout:90000},async t=>{
 const s=await system(t,'test',20550),u=await s.member('retry-payer@example.test'),q=await s.quote(u,'stripe'),r=await s.begin(u,q);s.fake.down(true);
 for(let i=0;i<5;i++){s.db.prepare('UPDATE billing_jobs SET next_attempt=0 WHERE order_id=?').run(r.data.id);await s.tick();}
 const job=s.db.prepare('SELECT * FROM billing_jobs WHERE order_id=?').get(r.data.id);assert.equal(job.status,'failed');
 const admin=await s.member('billing-admin@example.test'),setup=(await s.call('auth/mfa/setup',admin.token,{password:s.password})).data;
 s.rel.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(admin.id,'admin',new Date().toISOString());assert.equal((await s.call('membership/billing/staff',admin.token)).status,403);admin.token=fixtureToken(s.dir,s.secret,{sub:admin.id,mfa:true});
 s.db.prepare("UPDATE billing_orders SET risk_state='financial_review' WHERE id=?").run(r.data.id);const queue=await s.call('membership/billing/staff',admin.token);assert.equal(queue.status,200);assert.equal(queue.data.items[0].riskState,'financial_review');assert.ok(!JSON.stringify(queue.data).includes('launch_envelope'));const retry='membership/billing/staff/jobs/'+job.id+'/retry';
 assert.equal((await s.call(retry,admin.token,{password:s.password,code:'000000'})).status,403);assert.equal(s.auth.prepare('SELECT failures FROM mfa_failures WHERE account=?').get(admin.id).failures,1);
 s.rel.prepare("UPDATE staff_members SET role='support' WHERE account=?").run(admin.id);assert.equal((await s.call('membership/billing/staff',admin.token)).status,200);assert.equal((await s.call(retry,admin.token,{password:s.password,code:hotp(setup.secret,Math.floor(Date.now()/30000))})).status,403);
 s.rel.prepare("UPDATE staff_members SET role='admin' WHERE account=?").run(admin.id);assert.equal((await s.call(retry,admin.token,{password:s.password,code:hotp(setup.secret,Math.floor(Date.now()/30000))})).status,200);assert.equal((await s.call(retry,admin.token,{password:s.password,code:hotp(setup.secret,Math.floor(Date.now()/30000))})).status,403);
 s.fake.down(false);s.db.prepare("UPDATE billing_jobs SET status='running',lease='expired-fictional-lease',lease_until=1 WHERE id=?").run(job.id);assert.equal((await s.tick()).status,'awaiting_payment');assert.equal(s.fake.sessions.size,1);await s.tick();assert.equal(s.fake.sessions.size,1);assert.equal(s.db.prepare('SELECT risk_state FROM billing_orders WHERE id=?').get(r.data.id).risk_state,'financial_review');
 const m=await s.member('billing-owner-mfa@example.test'),factor=(await s.call('auth/mfa/setup',m.token,{password:s.password})).data;m.token=fixtureToken(s.dir,s.secret,{sub:m.id,mfa:true});const mq=await s.quote(m,'paystack'),fresh=await s.quote(m,'paystack');assert.equal((await s.begin(m,mq)).status,403);const code=hotp(factor.secret,Math.floor(Date.now()/30000));assert.equal((await s.begin(m,mq,{code})).status,200);assert.equal((await s.begin(m,fresh,{code})).status,403,'A fresh quote cannot replay an owner authenticator code');
});

test('an out-of-order Stripe dispute remains held when its subscription payment later arrives',{timeout:90000},async t=>{
 const s=await system(t,'live',20560),u=await s.member('disputed-renewal@example.test'),q=await s.quote(u,'stripe'),r=await s.begin(u,q,{billingMode:'recurring'});await s.tick();const checkout=s.fake.paid('stripe',r.data.id),remote=s.fake.subscriptions.get(checkout.subscription);
 // Dispute objects contain a charge reference, rather than the checkout's owner metadata.
 const charge='ch_fictionaldisputed123';s.fake.transactions.set(charge,{id:charge,livemode:true,customer:remote.customer,payment_intent:'pi_fictionaldisputed123',metadata:{},disputed:true});
 const early=await s.fake.event(s.url,'stripe','charge.dispute.created',{id:'dp_fictional123',charge,payment_intent:'pi_fictionaldisputed123'});assert.equal(early.status,200);assert.equal(early.data.unmatched,true);assert.equal(s.db.prepare('SELECT count(*) n FROM billing_risk_signals').get().n,2);
 await s.fake.event(s.url,'stripe','checkout.session.completed',checkout);await s.drain();assert.equal((await s.call('membership/me',u.token)).data.plan,'free');assert.equal(s.db.prepare('SELECT risk_state FROM billing_orders WHERE id=?').get(r.data.id).risk_state,'financial_review');assert.equal(s.db.prepare('SELECT status FROM billing_periods WHERE order_id=?').get(r.data.id).status,'review');assert.equal(remote.cancel_at_period_end,true);
 assert.equal((await s.fake.event(s.url,'stripe','charge.dispute.created',{id:'dp_fictional123',charge,payment_intent:'pi_fictionaldisputed123'},{eventId:early.eventId})).data.duplicate,true);
 const later=await s.fake.event(s.url,'stripe','charge.dispute.closed',{id:'dp_fictional123',charge});assert.equal(later.status,200);assert.equal(later.data.unmatched,undefined);await s.call(`membership/billing/orders/${r.data.id}/refresh`,u.token,{});await s.drain();assert.equal((await s.call('membership/me',u.token)).data.plan,'free','Resolution requires a reviewed financial procedure, not a success replay');
});

test('member payment history pages privately, shows review holds and is available through restricted billing access',{timeout:90000},async t=>{
 const s=await system(t,'test',20570),payer=await s.member('payment-history@example.test'),other=await s.member('another-payer@example.test');
 const catalog=(await s.call('membership/catalog')).data;assert.deepEqual(catalog.checkoutProviders,['stripe','paystack','flutterwave']);assert.ok(catalog.checkoutCountries.includes('NG'));
 const unsupported=await s.call('membership/checkout-intents',payer.token,{provider:'stripe',plan:'plus',cycle:'monthly',country:'JP',currency:'USD'});
 assert.equal(unsupported.status,200);assert.equal(unsupported.data.status,'country_unavailable');assert.equal(unsupported.data.checkoutAvailable,false);assert.equal(unsupported.data.amount,999);
 assert.equal((await s.begin(payer,unsupported.data)).status,403);assert.equal((await s.call('membership/me',payer.token)).data.paidThrough,null);
 const q=await s.quote(payer,'stripe'),order=await s.begin(payer,q);assert.equal(order.status,200);await s.tick();
 const paid=s.fake.paid('stripe',order.data.id);await s.fake.event(s.url,'stripe','checkout.session.completed',paid);await s.drain();
 const original=(await s.call('membership/billing',payer.token)).data.receipts[0];assert.ok(original);
 const oldOrder=await s.begin(payer,await s.quote(payer,'stripe'));assert.equal(oldOrder.status,200);
 assert.equal((await s.call(`membership/billing/orders/${oldOrder.data.id}/close`,payer.token,{})).status,200);
 const quoteId=s.db.prepare('SELECT quote_id FROM billing_orders WHERE id=?').get(oldOrder.data.id).quote_id;
 assert.equal((await s.begin(payer,{id:quoteId})).status,409,'A closed quote needs a fresh confirmation and quote');
 const add=s.db.prepare(`INSERT INTO billing_periods(id,account,order_id,provider,mode,provider_ref,plan,amount,currency,starts_at,ends_at,status,paid_at)
  SELECT ?,account,order_id,provider,mode,?,plan,amount,currency,starts_at,ends_at,status,paid_at FROM billing_periods WHERE id=?`);
 for(let i=0;i<21;i++)add.run(randomUUID(),'fictional-page-'+i,original.id);
 const initial=(await s.call('membership/billing',payer.token)).data;
 assert.equal(initial.receipts.length,20);assert.ok(initial.receiptCursor);
 const endpoint='membership/billing/receipts?before='+initial.receiptCursor;
 const page=(await s.call(endpoint,payer.token)).data;
 assert.equal(page.nextCursor,null);assert.equal(page.items.length,2);assert.equal(page.items.at(-1).id,original.id);
 assert.equal(new Set([...initial.receipts,...page.items].map(record=>record.id)).size,22);
 assert.deepEqual((await s.call(endpoint,other.token)).data.items,[]);
 assert.equal((await s.call('membership/billing/receipts/'+original.id,other.token)).status,404);
 assert.equal((await s.call('membership/billing/receipts?before=bad',payer.token)).status,400);
 s.db.prepare("UPDATE billing_orders SET risk_state='financial_review' WHERE id=?").run(order.data.id);
 const detail=(await s.call('membership/billing/receipts/'+original.id,payer.token)).data;
 assert.equal(detail.status,'review');assert.equal(detail.currency,'USD');assert.equal(detail.mode,'test');
 assert.equal(detail.amount,q.amount);assert.equal(detail.provider_ref,undefined);assert.equal(detail.account,undefined);
 const record=paymentRecordText(detail);
 assert.match(record,/TEST PAYMENT .* no real charge/);assert.match(record,/Amount: 9\.99 USD/);assert.match(record,/Status: under review/);
 assert.match(record,/not a tax invoice/);assert.doesNotMatch(record,/Recorded period|payment-history@example\.test|provider_ref/);
 const restriction=randomUUID();s.auth.prepare("INSERT INTO moderation_cases(id,account,report_id,action,reason_code,member_reason,staff_note,created_by,created_role,created_at,client_id,request_hash) VALUES(?,?,?,'suspend','other','Fictional billing fixture','','fixture','system',?,?,?)").run(restriction,payer.id,'fixture-report',new Date().toISOString(),restriction,'hash');
 const portal=await s.call('auth/moderation/access',null,{email:payer.email,password:s.password});assert.equal(portal.status,200);
 const privacy=portal.data.privacySession.token;
 assert.equal((await s.call(endpoint,privacy)).status,401);
 assert.equal((await s.call('auth/privacy/billing/receipts?before='+initial.receiptCursor,privacy)).data.items.at(-1).id,original.id);
 assert.deepEqual((await s.call('auth/privacy/billing/receipts/'+original.id,privacy)).data,detail);
});


test('staff can find financial holds without a worker job and export bounded payment records with fresh MFA',{timeout:90000},async t=>{
 const s=await system(t,'live',20580);
 const payer=await s.member('reconcile-payer@example.test');
 const admin=await s.member('reconcile-admin@example.test');
 const support=await s.member('reconcile-support@example.test');
 const setup=(await s.call('auth/mfa/setup',admin.token,{password:s.password})).data;
 s.rel.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(admin.id,'admin',new Date().toISOString());
 s.rel.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(support.id,'support',new Date().toISOString());
 const unconfirmed=admin.token;
 admin.token=fixtureToken(s.dir,s.secret,{sub:admin.id,mfa:true});
 support.token=fixtureToken(s.dir,s.secret,{sub:support.id,mfa:true});
 const route='membership/billing/staff/';
 const quote=await s.quote(payer,'stripe'),started=await s.begin(payer,quote);
 assert.equal(started.status,200);
 await s.tick();
 const paid=s.fake.paid('stripe',started.data.id);
 await s.fake.event(s.url,'stripe','checkout.session.completed',paid);
 await s.drain();
 const id=started.data.id;
 const dispute=await s.fake.event(s.url,'stripe','charge.dispute.created',{id:'dp_reconciliation_fixture',payment_intent:s.db.prepare('SELECT provider_payment FROM billing_orders WHERE id=?').get(id).provider_payment});
 assert.equal(dispute.status,200);
 assert.equal((await s.call('membership/me',payer.token)).data.plan,'free');
 s.db.prepare('DELETE FROM billing_jobs WHERE order_id=?').run(id);
 const testId=randomUUID();
 s.db.prepare(`INSERT INTO billing_orders(id,account,owner_hash,quote_id,client_id,request_hash,provider,mode,billing_mode,
  plan,cycle,amount,consent_version,consent_at,credential_version,status,created_at,updated_at,expires_at)
  SELECT ?,account,owner_hash,'',?,'','flutterwave','test',billing_mode,plan,cycle,amount,consent_version,consent_at,
   credential_version,'test_paid',created_at,updated_at,expires_at FROM billing_orders WHERE id=?`).run(testId,testId,id);
 const paidAt=s.db.prepare('SELECT paid_at FROM billing_periods WHERE order_id=?').get(id).paid_at;
 const addPayment=s.db.prepare(`INSERT INTO billing_periods
  (id,account,order_id,provider,mode,provider_ref,plan,amount,currency,starts_at,ends_at,status,paid_at)
  VALUES(?,?,?,?,?,?,'plus',999,'USD',0,1,'paid',?)`);
 addPayment.run(randomUUID(),payer.id,testId,'flutterwave','test','fictional-test-only',paidAt);
 const orders=await s.call(route+'orders',support.token);
 assert.equal(orders.status,200);
 assert.deepEqual(orders.data.items.map(item=>item.id),[id]);
 assert.deepEqual((await s.call(route+'orders?mode=test&view=all&provider=flutterwave',support.token)).data.items.map(item=>item.id),[testId]);
 assert.deepEqual((await s.call(route+'orders?provider=paystack',support.token)).data.items,[]);
 assert.equal((await s.call(route+'orders?before=bad',support.token)).status,400);
 const detail=await s.call(route+'orders/'+id,support.token);
 assert.equal(detail.status,200);
 assert.equal(detail.data.payments[0].status,'review');
 assert.ok(detail.data.events.some(event=>event.event==='payment.recorded'));
 assert.ok(!JSON.stringify(detail.data).includes(payer.id));
 assert.ok(!JSON.stringify(detail.data).includes('provider_ref'));
 assert.equal((await s.call(route+'orders/'+testId,support.token)).data.order.mode,'test');
 assert.equal((await s.call(route+'orders/'+randomUUID(),support.token)).status,404);
 assert.equal((await s.call(route+'orders/'+id,payer.token)).status,403);
 assert.equal((await s.call(route+'orders',unconfirmed)).status,403);
 s.rel.prepare("UPDATE staff_members SET role='security' WHERE account=?").run(support.id);
 assert.equal((await s.call(route+'orders',support.token)).status,403);
 s.rel.prepare("UPDATE staff_members SET role='support' WHERE account=?").run(support.id);

 const day=paidAt.slice(0,10);
 const body={mode:'live',provider:'stripe',from:day,to:day,password:s.password,code:hotp(setup.secret,Math.floor(Date.now()/30000))};
 assert.equal((await s.call(route+'export',support.token,body)).status,403);
 assert.equal((await s.call(route+'export',admin.token,{...body,to:'2026-02-31'})).status,400);
 assert.equal((await s.call(route+'export',admin.token,{...body,from:'2025-01-01',to:'2025-02-01'})).status,400);
 assert.equal((await s.call(route+'export',admin.token,{...body,code:'FFFF'})).status,403);
 addPayment.run(randomUUID(),payer.id,id,'stripe','live','-FORMULA',paidAt);
 addPayment.run(randomUUID(),payer.id,id,'stripe','live','unexpected@private.test',paidAt);
 const exported=await s.call(route+'export',admin.token,body);
 assert.equal(exported.status,200,JSON.stringify(exported.data));
 assert.equal(exported.data.rowCount,3);
 assert.equal(exported.data.filename,'solace-payments-live-'+day+'-'+day+'.csv');
 assert.match(exported.data.csv,/"original_amount_minor","currency","record_status"/);
 assert.match(exported.data.csv,/"999","USD","review"/);
 assert.match(exported.data.csv,/"'-FORMULA"/);
 assert.ok(!exported.data.csv.includes('unexpected@private.test'));
 assert.ok(!exported.data.csv.includes(payer.id));
 assert.ok(!exported.data.csv.includes('fictional-test-only'));
 assert.equal((await s.call(route+'export',admin.token,body)).status,403,'A used authenticator code cannot export twice');
 const history=s.db.prepare("SELECT event,note FROM billing_audit WHERE actor=? AND event LIKE 'billing.staff_%'").all(admin.id);
 assert.equal(history.length,1);
 assert.equal(history[0].event,'billing.staff_exported');
 assert.deepEqual(JSON.parse(history[0].note),{mode:'live',provider:'stripe',from:day,to:day,count:3});
 assert.equal(s.db.prepare("SELECT count(*) n FROM billing_audit WHERE order_id=? AND event='billing.staff_order_viewed'").get(id).n,1);
 assert.equal((await s.call('membership/me',payer.token)).data.plan,'free');
});
